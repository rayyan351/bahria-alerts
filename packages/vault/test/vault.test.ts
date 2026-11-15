import { describe, expect, it } from "vitest";
import { generateVaultKeys, isVaultError, keyIdOf, open, publicKeyOf, seal, sealedKeyId, type VaultErrorCode } from "../src/index.js";

const keys = generateVaultKeys();
const other = generateVaultKeys();

const code = (fn: () => unknown): VaultErrorCode | "none" => {
  try {
    fn();
    return "none";
  } catch (err) {
    if (isVaultError(err)) return err.code;
    throw err;
  }
};

describe("vault", () => {
  it("round-trips a password, including non-ASCII", () => {
    for (const pw of ["hunter2", "pässwörd 🔐 with spaces", ""]) {
      expect(open(keys.privateKey, seal(keys.publicKey, pw, "02-134241-055"), "02-134241-055")).toBe(pw);
    }
  });

  it("never produces the same output twice for the same input", () => {
    expect(seal(keys.publicKey, "pw", "x")).not.toBe(seal(keys.publicKey, "pw", "x"));
  });

  it("does not contain the plaintext or the context", () => {
    const sealed = seal(keys.publicKey, "MySecretPassword", "02-134241-055");
    expect(sealed).not.toContain("MySecretPassword");
    expect(sealed).not.toContain("02-134241-055");
  });

  it("refuses to open under another student's enrollment (copied rows)", () => {
    const sealed = seal(keys.publicKey, "pw", "02-000000-001");
    expect(code(() => open(keys.privateKey, sealed, "02-000000-002"))).toBe("OPEN_FAILED");
  });

  it("detects tampering with any part", () => {
    const parts = seal(keys.publicKey, "pw", "c").split(".");
    for (const i of [2, 3, 4]) {
      const changed = [...parts];
      const bytes = Buffer.from(changed[i]!, "base64url");
      bytes[0] = bytes[0]! ^ 1;
      changed[i] = bytes.toString("base64url");
      expect(code(() => open(keys.privateKey, changed.join("."), "c"))).toBe("OPEN_FAILED");
    }
  });

  it("picks the right key during a rotation and reports an unknown one", () => {
    const sealed = seal(keys.publicKey, "pw", "c");
    expect(open([other.privateKey, keys.privateKey], sealed, "c")).toBe("pw");
    expect(code(() => open(other.privateKey, sealed, "c"))).toBe("UNKNOWN_KEY");
    expect(sealedKeyId(sealed)).toBe(keys.keyId);
  });

  it("rejects malformed input and bad keys with clear codes", () => {
    expect(code(() => open(keys.privateKey, "plain text", "c"))).toBe("MALFORMED");
    expect(code(() => open(keys.privateKey, "v1.a.b.c.d", "c"))).toBe("UNKNOWN_KEY");
    expect(code(() => open(keys.privateKey, `v1.${keys.keyId}.AA.AA.AA`, "c"))).toBe("MALFORMED");
    expect(code(() => seal("not-a-key", "pw", "c"))).toBe("BAD_KEY");
    expect(code(() => open("not-a-key", seal(keys.publicKey, "pw", "c"), "c"))).toBe("BAD_KEY");
    expect(sealedKeyId("nope")).toBeNull();
  });

  it("derives the public key and id from the private key", () => {
    expect(publicKeyOf(keys.privateKey)).toBe(keys.publicKey);
    expect(keyIdOf(keys.publicKey)).toBe(keys.keyId);
  });
});
