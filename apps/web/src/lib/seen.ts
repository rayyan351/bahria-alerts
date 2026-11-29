/*
 * "Read" for alerts lives in this browser only: the time the student last marked them read. Nothing
 * is stored on the server, so it never changes what is sent or to whom.
 */

const KEY = "ba.alertsSeenAt";
export const SEEN_EVENT = "ba:alerts-seen";

export function seenAt(): number {
  try {
    return Number(window.localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markSeen(at = Date.now()): void {
  try {
    window.localStorage.setItem(KEY, String(at));
  } catch {
    // Private mode or storage blocked: everything just stays "unread" this visit.
  }
  window.dispatchEvent(new Event(SEEN_EVENT));
}
