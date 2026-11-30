/*
 * The checker's real schedule (neon.ts triggers), so the site can say when the next round is.
 * Cron is UTC; Pakistan is UTC+5 with no daylight saving.
 *   Day:   every 30 minutes, 08:00 to 22:30 PKT  (UTC hours 3 to 17, minutes 0 and 30)
 *   Night: 23:00, 01:00, 03:00, 05:00, 07:00 PKT (UTC hours 18, 20, 22, 0, 2, minute 0)
 */

const MINUTE = 60_000;
const NIGHT_HOURS_UTC = new Set([18, 20, 22, 0, 2]);

export function isRound(d: Date): boolean {
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  if (m !== 0 && m !== 30) return false;
  if (h >= 3 && h <= 17) return true;
  return m === 0 && NIGHT_HOURS_UTC.has(h);
}

/** The next scheduled check strictly after `now`. */
export function nextRound(now: Date): Date {
  const t = new Date(now);
  t.setUTCSeconds(0, 0);
  t.setUTCMinutes(t.getUTCMinutes() < 30 ? 30 : 60);
  for (let i = 0; i < 12; i++) {
    if (isRound(t) && t.getTime() > now.getTime()) return t;
    t.setTime(t.getTime() + 30 * MINUTE);
  }
  return t; // unreachable: rounds are never more than 2 h apart
}

export const pktHour = (d: Date) => (d.getUTCHours() + 5) % 24;

/** Dark in Karachi: the landing scene switches to night. */
export const isNight = (d: Date) => {
  const h = pktHour(d);
  return h >= 19 || h < 6;
};

/** "4:30 pm" in Pakistan time. */
export function formatPkt(d: Date): string {
  const h = pktHour(d);
  const m = d.getUTCMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
