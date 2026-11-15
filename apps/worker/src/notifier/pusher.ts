import webpush, { WebPushError } from "web-push";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  /** JSON the service worker turns into a notification. Encrypted end to end: the push service can't read it. */
  payload: string;
  /** Seconds the push service keeps trying to reach an offline device. */
  ttlSeconds: number;
  urgency: "normal" | "high";
}

/** Why a push failed. "gone": the device unsubscribed or the browser data was cleared; delete it. */
export class PushFailure extends Error {
  constructor(
    readonly kind: "gone" | "retry" | "rejected",
    message: string,
    readonly statusCode: number | null,
  ) {
    super(message);
    this.name = "PushFailure";
  }
}

export interface Pusher {
  /** Resolves when the push service accepted the message. Throws PushFailure otherwise. */
  send(target: PushTarget, message: PushMessage): Promise<void>;
}

export interface VapidSettings {
  publicKey: string;
  privateKey: string;
  /** "mailto:..." or an https URL the push services can contact about abuse. */
  subject: string;
}

/** Sends through the browser vendors' push services (Web Push protocol, RFC 8030, with VAPID). */
export class WebPusher implements Pusher {
  constructor(private readonly vapid: VapidSettings) {}

  async send(target: PushTarget, message: PushMessage): Promise<void> {
    try {
      await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, message.payload, {
        vapidDetails: this.vapid,
        TTL: message.ttlSeconds,
        urgency: message.urgency,
        timeout: 15_000,
      });
    } catch (err) {
      throw classifyPushError(err);
    }
  }
}

export function classifyPushError(err: unknown): PushFailure {
  if (err instanceof WebPushError) {
    const s = err.statusCode;
    if (s === 404 || s === 410) return new PushFailure("gone", `Subscription is gone (${s})`, s);
    if (s === 429 || s >= 500) return new PushFailure("retry", `Push service busy (${s})`, s);
    // 400/401/403/413: our request or keys are wrong. Retrying won't help; the admin needs to know.
    return new PushFailure("rejected", `Push service rejected the message (${s})`, s);
  }
  // Network error or timeout.
  return new PushFailure("retry", `Push failed: ${(err as Error).message.slice(0, 120)}`, null);
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  return webpush.generateVAPIDKeys();
}
