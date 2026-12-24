import { schema } from "@bahria-alerts/db";
import { and, asc, count, eq, gt, lt, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { signInAttempts } = schema;
const MINUTE = 60_000;

/**
 * Every sign-in attempt is a real CMS login, and too many wrong passwords could get a student's
 * CMS account locked. So: at most 3 tries per enrollment per 15 minutes, and 10 per IP per hour
 * (a shared university Wi-Fi IP still leaves room for a few students in a row).
 */
export const LIMITS = {
  enrollment: { max: 3, windowMs: 15 * MINUTE },
  ip: { max: 10, windowMs: 60 * MINUTE },
} as const;

/** Keys are hashed: the table never holds an enrollment number or an IP address. */
const keyOf = (kind: keyof typeof LIMITS, value: string) => `${kind}:${createHash("sha256").update(`bahria-alerts:${kind}:${value}`).digest("hex").slice(0, 32)}`;

/** Refuses the attempt (429 with Retry-After) if any limit is used up; otherwise records it. */
export async function takeSignInAttempt(deps: WebDeps, enrollment: string, ip: string): Promise<void> {
  const now = deps.now();
  const checks = [
    { key: keyOf("enrollment", enrollment), ...LIMITS.enrollment, message: "Too many tries for this enrollment. To keep your CMS account safe, wait a few minutes." },
    { key: keyOf("ip", ip), ...LIMITS.ip, message: "Too many sign-in tries from this network. Please wait a bit." },
  ];

  // Counting and recording are one step: tries for the same enrollment or network wait for each other
  // here, so two sent at the same moment can't both take the last one. Keys are locked in a fixed
  // order (no deadlocks), and the locks end with the transaction, before the slow CMS sign-in.
  await deps.db.transaction(async (tx) => {
    for (const key of checks.map((c) => c.key).sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    for (const c of checks) {
      const recent = and(eq(signInAttempts.key, c.key), gt(signInAttempts.at, new Date(now.getTime() - c.windowMs)));
      const [row] = await tx.select({ n: count() }).from(signInAttempts).where(recent);
      if ((row?.n ?? 0) >= c.max) {
        const [oldest] = await tx.select({ at: signInAttempts.at }).from(signInAttempts).where(recent).orderBy(asc(signInAttempts.at)).limit(1);
        const retryAfter = Math.max(1, Math.ceil(((oldest?.at.getTime() ?? now.getTime()) + c.windowMs - now.getTime()) / 1000));
        throw new HttpError(429, "TOO_MANY_TRIES", c.message, { "retry-after": String(retryAfter) });
      }
    }
    await tx.insert(signInAttempts).values(checks.map((c) => ({ key: c.key, at: now })));
  });
  // Housekeeping: nothing older than a day is ever needed.
  await deps.db.delete(signInAttempts).where(lt(signInAttempts.at, new Date(now.getTime() - 24 * 60 * MINUTE)));
}
