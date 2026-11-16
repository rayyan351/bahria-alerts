/*
 * What a student's attendance means for them: their percentage, and how many hours they can still
 * miss (or must attend) to stay at Bahria's minimum. Pure arithmetic on the CMS's hour counts.
 */

/** Bahria's attendance rule: at least 75% of class hours (confirmed by the owner, 16 Nov 2026). */
export const ATTENDANCE_MIN_PERCENT = 75;

/** Below this many spare hours a course is "close to the limit": about two classes. */
export const ATTENDANCE_EDGE_HOURS = 3;

/**
 * - `safe`: at or above the minimum with room to spare.
 * - `edge`: at or above the minimum, but one or two missed classes would drop it below.
 * - `short`: below the minimum.
 * - `none`: no class hours counted yet.
 */
export type AttendanceState = "safe" | "edge" | "short" | "none";

export interface AttendanceOutlook {
  /** Present / total, rounded DOWN to one decimal, so 74.96% never shows as 75%. Null with no hours. */
  percent: number | null;
  state: AttendanceState;
  /** Hours they can still be absent and stay at the minimum, rounded down to half hours. 0 when short. */
  canMissHours: number;
  /** Hours they must attend in a row to get back to the minimum, rounded up to half hours. 0 when not short. */
  needHours: number;
}

const EPS = 1e-9;
const floorHalf = (h: number) => Math.max(0, Math.floor(h * 2 + EPS) / 2);
const ceilHalf = (h: number) => Math.max(0, Math.ceil(h * 2 - EPS) / 2);

export function attendanceOutlook(presentHours: number, totalHours: number, minPercent = ATTENDANCE_MIN_PERCENT): AttendanceOutlook {
  const present = Math.max(0, presentHours);
  const total = Math.max(present, totalHours);
  if (total <= 0) return { percent: null, state: "none", canMissHours: 0, needHours: 0 };

  const min = minPercent / 100;
  const percent = Math.floor((present / total) * 1000 + EPS) / 10;

  if (present + EPS >= min * total) {
    // Absent x more hours: present / (total + x) >= min  =>  x <= present / min - total
    const canMissHours = min > 0 ? floorHalf(present / min - total) : Number.POSITIVE_INFINITY;
    return { percent, state: canMissHours < ATTENDANCE_EDGE_HOURS ? "edge" : "safe", canMissHours, needHours: 0 };
  }
  // Attend y hours in a row: (present + y) / (total + y) >= min  =>  y >= (min * total - present) / (1 - min)
  return { percent, state: "short", canMissHours: 0, needHours: ceilHalf((min * total - present) / (1 - min)) };
}

/** "1.5 hours", "1 hour", "12 hours". */
export function formatHours(h: number): string {
  const n = Number.isInteger(h) ? String(h) : h.toFixed(1);
  return `${n} ${h === 1 ? "hour" : "hours"}`;
}
