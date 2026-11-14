import { PORTAL_UTC_OFFSET } from "../config.js";

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

export interface PortalDate {
  /** ISO 8601 with the portal's offset, e.g. "2026-10-18T00:00:00+05:00". */
  iso: string;
  /** Exactly what the portal showed, for display and debugging. */
  raw: string;
}

/**
 * Parses LMS dates. Seen formats:
 *   "18 October 2026-12:00 am"
 *   "12 November 2026 - 12:45 pm"   (extended deadlines have spaces around the dash)
 *   "16 November 2026"              (date only, treated as 00:00)
 *
 * Note: "12:00 am" on 18 October is MIDNIGHT AT THE START of the 18th,
 * i.e. the night between the 17th and the 18th. Display code must make that clear.
 */
export function parsePortalDate(input: string): PortalDate | null {
  const raw = input.replace(/\s+/g, " ").trim();
  const m = raw.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})(?:\s*-?\s*(\d{1,2}):(\d{2})\s*([ap]\.?m\.?))?$/i);
  if (!m) return null;

  const [, dayStr, monthName, yearStr, hourStr, minuteStr, meridiem] = m;
  const month = MONTHS[monthName!.toLowerCase()];
  const day = Number(dayStr);
  const year = Number(yearStr);
  if (!month || day < 1 || day > daysInMonth(year, month)) return null;

  let hour = 0;
  let minute = 0;
  if (hourStr !== undefined) {
    hour = Number(hourStr);
    minute = Number(minuteStr);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = meridiem!.toLowerCase().startsWith("p");
    if (hour === 12) hour = pm ? 12 : 0;
    else if (pm) hour += 12;
  }

  const iso = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00${PORTAL_UTC_OFFSET}`;
  return { iso, raw };
}

const pad = (n: number) => String(n).padStart(2, "0");
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
