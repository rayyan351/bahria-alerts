import { schema, type Db } from "@bahria-alerts/db";
import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type { Logger } from "../logger.js";
import type { Mailer } from "./mailer.js";
import { renderDigest, type RenderOptions } from "./render.js";

const { deliveries, events, users } = schema;

export const MAX_ATTEMPTS = 5;

/**
 * Sends every pending delivery, grouped into one email per person.
 * A delivery is marked sent only after the provider accepted the email, so a crash or provider
 * error means it is retried next cycle. Reminders whose deadline has passed are dropped.
 */
export async function flushDeliveries(db: Db, mailer: Mailer, opts: RenderOptions, log: Logger): Promise<{ sent: number; failed: number }> {
  const pending = await db
    .select({ deliveryId: deliveries.id, attempts: deliveries.attempts, email: users.email, kind: events.kind, payload: events.payload })
    .from(deliveries)
    .innerJoin(events, eq(deliveries.eventId, events.id))
    .innerJoin(users, eq(deliveries.userId, users.id))
    .where(and(eq(deliveries.status, "pending"), eq(deliveries.channel, "email"), eq(users.active, true), isNotNull(users.email), lt(deliveries.attempts, MAX_ATTEMPTS)))
    .orderBy(asc(events.createdAt));

  const expired = pending.filter((d) => d.kind.startsWith("reminder_") && typeof d.payload.deadline === "string" && new Date(d.payload.deadline) <= opts.now);
  if (expired.length > 0) {
    await db.update(deliveries).set({ status: "expired" }).where(inArray(deliveries.id, expired.map((d) => d.deliveryId)));
  }
  const expiredIds = new Set(expired.map((d) => d.deliveryId));

  const byEmail = new Map<string, typeof pending>();
  for (const d of pending) {
    if (expiredIds.has(d.deliveryId)) continue;
    byEmail.set(d.email!, [...(byEmail.get(d.email!) ?? []), d]);
  }

  let sent = 0;
  let failed = 0;
  for (const [email, group] of byEmail) {
    const ids = group.map((d) => d.deliveryId);
    const message = renderDigest(group, opts);
    try {
      await mailer.send({ to: email, ...message });
      await db.update(deliveries).set({ status: "sent", sentAt: opts.now }).where(inArray(deliveries.id, ids));
      sent += ids.length;
    } catch (err) {
      failed += ids.length;
      const lastError = (err as Error).message.slice(0, 300);
      for (const d of group) {
        const attempts = d.attempts + 1;
        await db.update(deliveries).set({ attempts, lastError, status: attempts >= MAX_ATTEMPTS ? "failed" : "pending" }).where(eq(deliveries.id, d.deliveryId));
      }
      log.warn("Email failed; will retry next cycle", { events: ids.length, error: lastError });
    }
  }
  return { sent, failed };
}
