import { schema } from "@bahria-alerts/db";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { pushSubscriptions } = schema;

/** More than this per person is a bug or abuse, not a real person's devices. */
export const MAX_DEVICES = 10;

const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, "Bad key encoding").max(200);

/** The shape of PushSubscription.toJSON() in the browser, plus an optional label. */
export const subscribeInput = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: b64url, auth: b64url }),
  deviceLabel: z.string().trim().max(60).optional(),
});

export const unsubscribeInput = z.object({ endpoint: z.string().max(1000) });

/**
 * Saves a device. Re-subscribing the same browser updates it; a browser that moves to another
 * account (someone else signs in on it) moves with it, so alerts never go to the wrong person.
 */
export async function subscribeDevice(deps: WebDeps, userId: string, input: z.infer<typeof subscribeInput>): Promise<void> {
  const [existing] = await deps.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, input.endpoint));
  if (!existing || existing.userId !== userId) {
    const [row] = await deps.db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if ((row?.n ?? 0) >= MAX_DEVICES) throw new HttpError(409, "TOO_MANY_DEVICES", `You can turn on alerts on up to ${MAX_DEVICES} devices. Remove one in settings first.`);
  }
  const values = { userId, p256dh: input.keys.p256dh, auth: input.keys.auth, deviceLabel: input.deviceLabel ?? null, failures: 0 };
  await deps.db
    .insert(pushSubscriptions)
    .values({ endpoint: input.endpoint, createdAt: deps.now(), ...values })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
}

/** Removes one of your own devices, by endpoint (from this browser) or by id (from settings). */
export async function removeDevice(deps: WebDeps, userId: string, by: { endpoint: string } | { id: string }): Promise<void> {
  const match = "endpoint" in by ? eq(pushSubscriptions.endpoint, by.endpoint) : eq(pushSubscriptions.id, by.id);
  await deps.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), match));
}
