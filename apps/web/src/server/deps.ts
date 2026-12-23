import { connect, type Db } from "@bahria-alerts/db";
import { BahriaPortalClient, type CmsCredentials, type CmsSignIn } from "@bahria-alerts/portal-client";
import { z } from "zod";

/** The CMS sign-in is the only portal call the web app ever makes. */
export interface SignInPortal {
  signIn(creds: CmsCredentials): Promise<CmsSignIn>;
}

export interface Logger {
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

/** Everything the server code needs. Tests build their own; the app builds one from env. */
export interface WebDeps {
  db: Db;
  now: () => Date;
  createPortal: () => SignInPortal;
  /** Vault public key: seals passwords. The web app never has the private key. */
  vaultPublicKey: string;
  vapidPublicKey: string | undefined;
  /** The app's origin for write checks; undefined = the request's own origin. */
  appOrigin: string | undefined;
  log: Logger;
}

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  CREDENTIALS_PUBLIC_KEY: z.string().min(40),
  VAPID_PUBLIC_KEY: z.string().optional(),
  APP_ORIGIN: z.url().optional(),
  CREDENTIALS_PRIVATE_KEY: z.undefined({ message: "CREDENTIALS_PRIVATE_KEY must never be set on the web app" }).optional(),
});

/** Never logs values: only codes, counts and messages. */
export const consoleLogger: Logger = {
  info: (m, d) => console.log(`INFO ${m}${d ? ` ${JSON.stringify(d)}` : ""}`),
  warn: (m, d) => console.warn(`WARN ${m}${d ? ` ${JSON.stringify(d)}` : ""}`),
  error: (m, d) => console.error(`ERROR ${m}${d ? ` ${JSON.stringify(d)}` : ""}`),
};

let cached: WebDeps | undefined;

/** Built once per server instance (one small connection pool each). */
export function getDeps(): WebDeps {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Web app settings are wrong: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ")}`);
  }
  const env = parsed.data;
  cached = {
    db: connect(env.DATABASE_URL).db,
    now: () => new Date(),
    createPortal: () => new BahriaPortalClient(),
    vaultPublicKey: env.CREDENTIALS_PUBLIC_KEY,
    vapidPublicKey: env.VAPID_PUBLIC_KEY,
    appOrigin: env.APP_ORIGIN,
    log: consoleLogger,
  };
  return cached;
}
