import type { DbHandle } from "@bahria-alerts/db";
import { BahriaPortalClient } from "@bahria-alerts/portal-client";
import { randomUUID } from "node:crypto";
import { runCycle, type CycleDeps, type CycleMode, type CycleResult } from "./cycle.js";
import type { Env } from "./env.js";
import { acquireLease, releaseLease } from "./lease.js";
import type { Logger } from "./logger.js";
import { ConsoleMailer, ResendMailer } from "./notifier/mailer.js";
import { WebPusher } from "./notifier/pusher.js";
import { FcmWaker, parseServiceAccount, type WidgetWaker } from "./notifier/waker.js";
import { ensureOwner } from "./store.js";

/** A check must finish well inside this. Neon Functions allow 15 minutes; a normal check takes about a minute. */
export const LEASE_TTL_MS = 14 * 60_000;

/** Builds everything a check needs from settings. Shared by the CLI and the Neon Function. */
export async function buildDeps(env: Env, handle: DbHandle, log: Logger): Promise<CycleDeps> {
  return {
    db: handle.db,
    createPortal: () => new BahriaPortalClient(),
    owner: await ensureOwner(handle.db, { email: env.OWNER_EMAIL, name: env.OWNER_NAME, enrollment: env.BAHRIA_ENROLLMENT, campusId: env.BAHRIA_CAMPUS_ID }, new Date()),
    ownerPassword: env.BAHRIA_PASSWORD,
    vaultKeys: (env.CREDENTIALS_PRIVATE_KEY ?? "").split(",").map((k) => k.trim()).filter(Boolean),
    mailer: env.RESEND_API_KEY ? new ResendMailer(env.RESEND_API_KEY, env.EMAIL_FROM) : new ConsoleMailer(),
    pusher:
      env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
        ? new WebPusher({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT ?? `mailto:${env.OWNER_EMAIL}` })
        : undefined,
    waker: makeWaker(env, log),
    log,
    now: () => new Date(),
    attendanceWarnBelow: env.ATTENDANCE_WARN_BELOW,
    surveyAutofill: env.SURVEY_AUTOFILL === "on",
  };
}

/** A broken FCM setting must never stop the checker: widgets then just refresh on their own. */
function makeWaker(env: Env, log: Logger): WidgetWaker | undefined {
  if (!env.FCM_SERVICE_ACCOUNT) return undefined;
  try {
    return new FcmWaker(parseServiceAccount(env.FCM_SERVICE_ACCOUNT));
  } catch (err) {
    log.error("FCM_SERVICE_ACCOUNT could not be read; widgets won't be woken", { message: (err as Error).message });
    return undefined;
  }
}

/** Runs one check unless another one is already running. Returns null when it was skipped for that reason. */
export async function runExclusive(deps: CycleDeps, mode: CycleMode = "full"): Promise<CycleResult | null> {
  const holder = randomUUID();
  if (!(await acquireLease(deps.db, holder, deps.now(), LEASE_TTL_MS))) {
    deps.log.info("Another check is already running; skipping this one");
    return null;
  }
  try {
    return await runCycle(deps, mode);
  } finally {
    await releaseLease(deps.db, holder);
  }
}
