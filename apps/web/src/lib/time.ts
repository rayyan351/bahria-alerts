import { formatPkt, pktHour } from "./rounds";

/* Dates as students read them, always in Pakistan time (UTC+5), whatever the device's zone. */

const PKT_OFFSET = 5 * 3_600_000;
const DAY = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Days since the epoch in Pakistan time: equal for two moments on the same Karachi date. */
export const pktDay = (d: Date) => Math.floor((d.getTime() + PKT_OFFSET) / DAY);

/** "Today", "Yesterday", or "Mon 14 Nov". */
export function dayLabel(d: Date, now: Date): string {
  const diff = pktDay(now) - pktDay(d);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const local = new Date(d.getTime() + PKT_OFFSET);
  return `${WEEKDAYS[local.getUTCDay()]} ${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]}`;
}

export const clockLabel = formatPkt;

/** "just now", "12 min ago", "3 h ago", or the date. */
export function ago(d: Date, now: Date): string {
  const min = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${dayLabel(d, now)}, ${formatPkt(d)}`;
}

/** "at 4:30 pm" today, or "tomorrow at 1:00 am". */
export function whenLabel(d: Date, now: Date): string {
  const diff = pktDay(d) - pktDay(now);
  const prefix = diff === 1 ? "tomorrow " : diff > 1 ? `${dayLabel(d, now)} ` : "";
  return `${prefix}at ${formatPkt(d)}`;
}

export { pktHour };
