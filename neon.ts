import { defineConfig } from "@neon/config/v1";

const secret = (name: string) => ({ value: process.env[name], required: true as const });
const optional = (name: string) => ({ value: process.env[name], required: false as const, onUndefined: "skip" as const });

export default defineConfig({
  auth: false,

  functions: {
    // Runs one portal check per trigger delivery. Entry: apps/worker/src/function.ts
    checker: {
      name: "Bahria Alerts checker",
      source: "apps/worker/src/function.ts",
      // Deploy with: neon deploy --env apps/worker/.env
      env: {
        BAHRIA_ENROLLMENT: secret("BAHRIA_ENROLLMENT"),
        BAHRIA_PASSWORD: secret("BAHRIA_PASSWORD"),
        OWNER_EMAIL: secret("OWNER_EMAIL"),
        RESEND_API_KEY: secret("RESEND_API_KEY"),
        BAHRIA_CAMPUS_ID: optional("BAHRIA_CAMPUS_ID"),
        OWNER_NAME: optional("OWNER_NAME"),
        EMAIL_FROM: optional("EMAIL_FROM"),
        ATTENDANCE_WARN_BELOW: optional("ATTENDANCE_WARN_BELOW"),
        // Opens classmates' stored passwords. Generate with: pnpm --filter @bahria-alerts/vault keygen
        CREDENTIALS_PRIVATE_KEY: optional("CREDENTIALS_PRIVATE_KEY"),
        // Web push. Generate with: pnpm --filter @bahria-alerts/worker vapid-keys
        VAPID_PUBLIC_KEY: optional("VAPID_PUBLIC_KEY"),
        VAPID_PRIVATE_KEY: optional("VAPID_PRIVATE_KEY"),
        VAPID_SUBJECT: optional("VAPID_SUBJECT"),
        // Wakes Android widgets the moment a mark is found (Firebase service account JSON, base64).
        FCM_SERVICE_ACCOUNT: optional("FCM_SERVICE_ACCOUNT"),
        // "off" stops filling teacher surveys for everyone who chose "Fill them for me". Default: on.
        SURVEY_AUTOFILL: optional("SURVEY_AUTOFILL"),
      },
    },
  },

  // Cron is in UTC. Pakistan is UTC+5.
  triggers: {
    // Every 30 minutes from 8:00 am to 10:30 pm Pakistan time.
    "checks-day": { type: "schedule", function: "checker", cron: "*/30 3-17 * * *" },
    // Every 2 hours overnight: 11 pm, 1 am, 3 am, 5 am, 7 am Pakistan time.
    "checks-night": { type: "schedule", function: "checker", cron: "0 18,20,22,0,2 * * *" },
    // The mark watch, between the regular checks: every 5 minutes from 8:05 am to 6:55 pm Pakistan
    // time. Each run only looks at one student per class still waiting for its attendance mark,
    // and does nothing (one database query) when no class is waiting. See packages/core/src/watch.ts.
    "checks-watch": { type: "schedule", function: "checker", cron: "5,10,15,20,25,35,40,45,50,55 3-13 * * *" },
  },

  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) return {};
    // New non-default branches: auto-expire. Run `neon checkout <name>` to create one.
    if (!branch.exists) return { ttl: "7d" };
    return {};
  },
});
