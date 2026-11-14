const MINUTE = 60_000;

/**
 * How long to wait before the next check.
 * Daytime in Pakistan (8 am to 11 pm): every 30 minutes. Overnight: every 2 hours.
 * A few minutes of jitter keeps us from hitting the portal at the exact same second every time.
 */
export function nextDelayMs(now: Date, random: () => number = Math.random): number {
  const hourPkt = (now.getUTCHours() + 5) % 24;
  const base = hourPkt >= 8 && hourPkt < 23 ? 30 * MINUTE : 120 * MINUTE;
  const jitter = Math.round((random() * 2 - 1) * 3 * MINUTE);
  return base + jitter;
}
