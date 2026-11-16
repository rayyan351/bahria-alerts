import { lmsButtonLabel, lmsPageFor } from "@bahria-alerts/core";
import { schema, type Db } from "@bahria-alerts/db";
import { lmsCourseUrl } from "@bahria-alerts/portal-client";
import { and, asc, eq, inArray, isNotNull, like, lt } from "drizzle-orm";
import type { Logger } from "../logger.js";
import type { Mailer } from "./mailer.js";
import { PushFailure, type Pusher } from "./pusher.js";
import { renderDigest, renderPush, type RenderOptions } from "./render.js";

const { courses, deliveries, events, items, itemStatus, pushSubscriptions, users } = schema;

export const MAX_ATTEMPTS = 5;
/** A device that failed this many sends in a row (for reasons other than "gone") is dropped. */
export const MAX_DEVICE_FAILURES = 10;

export interface FlushStats {
  emailsSent: number;
  emailsFailed: number;
  pushSent: number;
  pushFailed: number;
}

/**
 * Sends every pending delivery: one email and one push notification per person, each grouping
 * everything they have waiting. A delivery is marked sent only after the provider accepted it,
 * so a crash or provider error means it is retried next cycle.
 * Without a pusher (no VAPID keys) push deliveries simply wait.
 */
export async function flushDeliveries(db: Db, channels: { mailer: Mailer; pusher?: Pusher | undefined }, opts: RenderOptions, log: Logger): Promise<FlushStats> {
  await expireStaleReminders(db, opts.now);
  const email = await flushEmail(db, channels.mailer, opts, log);
  const push = channels.pusher ? await flushPush(db, channels.pusher, opts, log) : { sent: 0, failed: 0 };
  return { emailsSent: email.sent, emailsFailed: email.failed, pushSent: push.sent, pushFailed: push.failed };
}

/** A reminder whose deadline has passed is no use to anyone: drop it on every channel. */
async function expireStaleReminders(db: Db, now: Date): Promise<void> {
  const reminders = await db
    .select({ id: deliveries.id, payload: events.payload })
    .from(deliveries)
    .innerJoin(events, eq(deliveries.eventId, events.id))
    .where(and(eq(deliveries.status, "pending"), like(events.kind, "reminder_%")));
  const stale = reminders.filter((d) => typeof d.payload.deadline === "string" && new Date(d.payload.deadline) <= now);
  if (stale.length > 0) await db.update(deliveries).set({ status: "expired" }).where(inArray(deliveries.id, stale.map((d) => d.id)));
}

const pendingOn = (channel: "email" | "push") =>
  and(eq(deliveries.status, "pending"), eq(deliveries.channel, channel), eq(users.active, true), lt(deliveries.attempts, MAX_ATTEMPTS));

interface Pending {
  deliveryId: string;
  attempts: number;
  kind: string;
  payload: Record<string, unknown>;
}

async function noteFailure(db: Db, group: Pending[], lastError: string): Promise<void> {
  for (const d of group) {
    const attempts = d.attempts + 1;
    await db.update(deliveries).set({ attempts, lastError, status: attempts >= MAX_ATTEMPTS ? "failed" : "pending" }).where(eq(deliveries.id, d.deliveryId));
  }
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
}

async function flushEmail(db: Db, mailer: Mailer, opts: RenderOptions, log: Logger): Promise<{ sent: number; failed: number }> {
  const pending = await db
    .select({ deliveryId: deliveries.id, attempts: deliveries.attempts, email: users.email, kind: events.kind, payload: events.payload })
    .from(deliveries)
    .innerJoin(events, eq(deliveries.eventId, events.id))
    .innerJoin(users, eq(deliveries.userId, users.id))
    .where(and(pendingOn("email"), isNotNull(users.email)))
    .orderBy(asc(events.createdAt));

  let sent = 0;
  let failed = 0;
  for (const [email, group] of groupBy(pending, (d) => d.email!)) {
    const ids = group.map((d) => d.deliveryId);
    try {
      await mailer.send({ to: email, ...renderDigest(group, opts) });
      await db.update(deliveries).set({ status: "sent", sentAt: opts.now }).where(inArray(deliveries.id, ids));
      sent += ids.length;
    } catch (err) {
      failed += ids.length;
      const lastError = (err as Error).message.slice(0, 300);
      await noteFailure(db, group, lastError);
      log.warn("Email failed; will retry next cycle", { events: ids.length, error: lastError });
    }
  }
  return { sent, failed };
}

/** The LMS page an event is about, with the button's words. Same rules as the web app's alert buttons. */
function lmsLink(
  d: { kind: string; payload: Record<string, unknown>; semesterEncodedId: string | null; courseEncodedId: string | null; itemType: string | null; deadlineAt: Date | null; submitted: boolean | null },
  now: Date,
): { label: string; url: string } | null {
  const page = lmsPageFor(d.kind, d.itemType ?? (typeof d.payload.itemType === "string" ? d.payload.itemType : null));
  if (!page || !d.semesterEncodedId || !d.courseEncodedId) return null;
  const deadline = d.deadlineAt ?? (typeof d.payload.deadline === "string" ? new Date(d.payload.deadline) : null);
  return { label: lmsButtonLabel(page, { kind: d.kind, submitted: d.submitted === true, deadline, now }), url: lmsCourseUrl(page, d.semesterEncodedId, d.courseEncodedId) };
}

/**
 * One notification per person per check, sent to each of their devices. It counts as delivered when
 * at least one device accepted it. Devices that are gone are deleted; someone left with no device
 * still has the alert on the web app's alerts page.
 */
async function flushPush(db: Db, pusher: Pusher, opts: RenderOptions, log: Logger): Promise<{ sent: number; failed: number }> {
  const pending = await db
    .select({
      deliveryId: deliveries.id, attempts: deliveries.attempts, userId: deliveries.userId, id: events.id, kind: events.kind, payload: events.payload,
      semesterEncodedId: courses.semesterEncodedId, courseEncodedId: courses.encodedId, itemType: items.type, deadlineAt: items.deadlineAt, submitted: itemStatus.submitted,
    })
    .from(deliveries)
    .innerJoin(events, eq(deliveries.eventId, events.id))
    .innerJoin(users, eq(deliveries.userId, users.id))
    .leftJoin(courses, eq(courses.id, events.courseId))
    .leftJoin(items, eq(items.id, events.itemId))
    .leftJoin(itemStatus, and(eq(itemStatus.itemId, events.itemId), eq(itemStatus.userId, deliveries.userId)))
    .where(pendingOn("push"))
    .orderBy(asc(events.createdAt));

  let sent = 0;
  let failed = 0;
  for (const [userId, group] of groupBy(pending, (d) => d.userId)) {
    const ids = group.map((d) => d.deliveryId);
    const devices = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (devices.length === 0) {
      await db.update(deliveries).set({ status: "failed", lastError: "No device subscribed" }).where(inArray(deliveries.id, ids));
      failed += ids.length;
      continue;
    }

    const notice = renderPush(group.map((d) => ({ ...d, lms: lmsLink(d, opts.now) })), opts);
    const payload = { title: notice.title, body: notice.body, url: notice.url, ...(notice.actions.length ? { actions: notice.actions } : {}) };
    const message = { payload: JSON.stringify(payload), ttlSeconds: notice.ttlSeconds, urgency: notice.urgency };
    let delivered = false;
    let lastError = "";
    for (const device of devices) {
      try {
        await pusher.send(device, message);
        delivered = true;
        await db.update(pushSubscriptions).set({ lastSuccessAt: opts.now, failures: 0 }).where(eq(pushSubscriptions.id, device.id));
      } catch (err) {
        const f = err instanceof PushFailure ? err : new PushFailure("retry", (err as Error).message, null);
        lastError = f.message;
        if (f.kind === "gone" || device.failures + 1 >= MAX_DEVICE_FAILURES) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
        } else {
          await db.update(pushSubscriptions).set({ failures: device.failures + 1 }).where(eq(pushSubscriptions.id, device.id));
        }
        if (f.kind === "rejected") log.error("A push service rejected our message: check the VAPID keys", { status: f.statusCode });
      }
    }

    if (delivered) {
      await db.update(deliveries).set({ status: "sent", sentAt: opts.now }).where(inArray(deliveries.id, ids));
      sent += ids.length;
    } else {
      failed += ids.length;
      await noteFailure(db, group, lastError.slice(0, 300));
      log.warn("Push failed on every device; will retry next cycle", { events: ids.length, error: lastError });
    }
  }
  return { sent, failed };
}
