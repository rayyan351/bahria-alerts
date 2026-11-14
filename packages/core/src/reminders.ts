import type { EventKind } from "./types.js";

const HOUR = 60 * 60 * 1000;

export interface ReminderCandidate {
  id: string;
  title: string;
  deadlineAt: Date | null;
  firstSeenAt: Date;
}

export interface ReminderDraft {
  kind: Extract<EventKind, "reminder_24h" | "reminder_3h">;
  itemId: string;
  /** Unique per item, kind and deadline: a reminder is sent once, and again only if the deadline moves. */
  dedupeKey: string;
  payload: Record<string, unknown>;
}

/**
 * Decides which deadline reminders are due right now. Pure: the caller stores them with
 * `dedupeKey` as a unique key, so calling this every cycle never produces a second copy.
 *
 * - 3-hour reminder: deadline is within 3 hours.
 * - 24-hour reminder: deadline is 3 to 24 hours away.
 * - No reminder straight after we first saw the item: the "new assignment" alert just said it.
 */
export function planReminders(items: ReminderCandidate[], now: Date): ReminderDraft[] {
  const drafts: ReminderDraft[] = [];
  for (const item of items) {
    if (!item.deadlineAt) continue;
    const left = item.deadlineAt.getTime() - now.getTime();
    if (left <= 0) continue;
    const knownFor = now.getTime() - item.firstSeenAt.getTime();

    let kind: ReminderDraft["kind"] | null = null;
    if (left <= 3 * HOUR) kind = knownFor >= 1 * HOUR ? "reminder_3h" : null;
    else if (left <= 24 * HOUR) kind = knownFor >= 6 * HOUR ? "reminder_24h" : null;
    if (!kind) continue;

    const deadline = item.deadlineAt.toISOString();
    drafts.push({
      kind,
      itemId: item.id,
      dedupeKey: `${kind}:${item.id}:${deadline}`,
      payload: { itemType: "assignment", title: item.title, deadline },
    });
  }
  return drafts;
}
