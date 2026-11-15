import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

/*
 * Sealed boxes for portal passwords.
 *
 * The web app holds only the PUBLIC key: it can seal a password but never read one back.
 * The checker holds the PRIVATE key and opens a password only for the moment it signs in.
 * A copy of the database alone reveals nothing.
 *
 * Scheme (v1): X25519 with a fresh ephemeral key per seal, HKDF-SHA256, AES-256-GCM.
 * The `context` string (the student's enrollment) is bound in as associated data, so a
 * sealed password copied onto another student's row fails to open.
 *
 * Format: v1.<keyId>.<ephemeralPublic>.<iv>.<ciphertext+tag>, each part base64url.
 */

const VERSION = "v1";
const INFO = Buffer.from("bahria-alerts/vault/v1");
const TAG_BYTES = 16;

export type VaultErrorCode = "MALFORMED" | "UNKNOWN_KEY" | "OPEN_FAILED" | "BAD_KEY";

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "VaultError";
  }
}

export const isVaultError = (err: unknown): err is VaultError => err instanceof VaultError;

export interface VaultKeys {
  /** Short id of the key pair, stored next to each sealed value so keys can be rotated. */
  keyId: string;
  /** Raw X25519 public key, base64url. Safe to publish. */
  publicKey: string;
  /** PKCS#8 DER private key, base64url. A secret: only the checker gets it. */
  privateKey: string;
}

const b64 = (buf: Buffer) => buf.toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url");

function rawPublic(key: KeyObject): Buffer {
  const x = key.export({ format: "jwk" }).x;
  if (!x) throw new VaultError("BAD_KEY", "Not an X25519 key");
  return unb64(x);
}

function importPublic(publicKey: string): KeyObject {
  try {
    const raw = unb64(publicKey);
    if (raw.length !== 32) throw new Error("wrong length");
    return createPublicKey({ key: { kty: "OKP", crv: "X25519", x: b64(raw) }, format: "jwk" });
  } catch {
    throw new VaultError("BAD_KEY", "The public key is not a valid X25519 key");
  }
}

function importPrivate(privateKey: string): KeyObject {
  try {
    const key = createPrivateKey({ key: unb64(privateKey), format: "der", type: "pkcs8" });
    if (key.asymmetricKeyType !== "x25519") throw new Error("wrong type");
    return key;
  } catch {
    throw new VaultError("BAD_KEY", "The private key is not a valid X25519 key");
  }
}

/** The key id is derived from the public key, so it never needs configuring separately. */
export function keyIdOf(publicKey: string): string {
  return createHash("sha256").update(unb64(publicKey)).digest("hex").slice(0, 12);
}

export function generateVaultKeys(): VaultKeys {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const pub = b64(rawPublic(publicKey));
  return { keyId: keyIdOf(pub), publicKey: pub, privateKey: b64(privateKey.export({ format: "der", type: "pkcs8" })) };
}

/** Recomputes the public key from a private key (the checker only needs the private one). */
export function publicKeyOf(privateKey: string): string {
  return b64(rawPublic(createPublicKey(importPrivate(privateKey))));
}

function deriveKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

const aadFor = (keyId: string, context: string) => Buffer.from(`${VERSION}.${keyId}.${context}`);

/** Seals `plaintext` so that only the holder of the matching private key can open it. */
export function seal(publicKey: string, plaintext: string, context: string): string {
  const recipient = importPublic(publicKey);
  const recipientRaw = rawPublic(recipient);
  const keyId = keyIdOf(publicKey);
  const eph = generateKeyPairSync("x25519");
  const ephRaw = rawPublic(eph.publicKey);
  const key = deriveKey(diffieHellman({ privateKey: eph.privateKey, publicKey: recipient }), ephRaw, recipientRaw);

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aadFor(keyId, context));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return [VERSION, keyId, b64(ephRaw), b64(iv), b64(body)].join(".");
}

/** The key id a sealed value was made with, or null if it isn't a sealed value. */
export function sealedKeyId(sealed: string): string | null {
  const parts = sealed.split(".");
  return parts.length === 5 && parts[0] === VERSION ? parts[1]! : null;
}

/**
 * Opens a sealed value. `privateKeys` may hold several keys during a rotation; the right one is
 * picked by key id. Throws VaultError: MALFORMED, UNKNOWN_KEY, or OPEN_FAILED (wrong context or tampering).
 */
export function open(privateKeys: string | string[], sealed: string, context: string): string {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== VERSION) throw new VaultError("MALFORMED", "Not a sealed value");
  const [, keyId, ephPart, ivPart, bodyPart] = parts as [string, string, string, string, string];

  const keys = (Array.isArray(privateKeys) ? privateKeys : [privateKeys]).map(importPrivate);
  const mine = keys.find((k) => keyIdOf(b64(rawPublic(createPublicKey(k)))) === keyId);
  if (!mine) throw new VaultError("UNKNOWN_KEY", `No private key for key id ${keyId}`);

  const ephRaw = unb64(ephPart);
  const iv = unb64(ivPart);
  const body = unb64(bodyPart);
  if (ephRaw.length !== 32 || iv.length !== 12 || body.length < TAG_BYTES) throw new VaultError("MALFORMED", "Sealed value has the wrong shape");

  try {
    const recipientRaw = rawPublic(createPublicKey(mine));
    const ephKey = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: b64(ephRaw) }, format: "jwk" });
    const key = deriveKey(diffieHellman({ privateKey: mine, publicKey: ephKey }), ephRaw, recipientRaw);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aadFor(keyId, context));
    decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    throw new VaultError("OPEN_FAILED", "The sealed value could not be opened");
  }
}
