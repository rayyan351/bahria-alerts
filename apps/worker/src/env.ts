import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /** Direct (non-pooled) connection, used only for migrations. Neon provides it. */
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  BAHRIA_ENROLLMENT: z.string().min(1),
  BAHRIA_PASSWORD: z.string().min(1),
  BAHRIA_CAMPUS_ID: z.string().default("2"),
  OWNER_EMAIL: z.email(),
  OWNER_NAME: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Bahria Alerts <onboarding@resend.dev>"),
  ATTENDANCE_WARN_BELOW: z.coerce.number().min(0).max(100).default(75),
  /**
   * Vault private key(s) that open classmates' stored passwords (pnpm --filter @bahria-alerts/vault keygen).
   * Comma-separated during a key rotation. Not needed while the owner is the only account.
   */
  CREDENTIALS_PRIVATE_KEY: z.string().optional(),
  /** Web push (pnpm --filter @bahria-alerts/worker vapid-keys). The public key also goes to the web app. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** Contact the push services can use about our messages. Defaults to mailto:OWNER_EMAIL. */
  VAPID_SUBJECT: z.string().optional(),
  /**
   * Firebase service account (JSON, or base64 of it) for waking Android widgets the moment a mark
   * is found. Optional: without it widgets refresh on their own every 30 minutes.
   */
  FCM_SERVICE_ACCOUNT: z.string().optional(),
  /** Kill switch for filling teacher surveys for students who chose it. "off" stops every submission. */
  SURVEY_AUTOFILL: z.enum(["on", "off"]).default("on"),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    // Only names are printed, never values.
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Missing or invalid settings in .env: ${missing}. See apps/worker/.env.example.`);
  }
  return parsed.data;
}
