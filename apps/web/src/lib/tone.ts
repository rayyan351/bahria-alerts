/*
 * One colour rule for attendance everywhere: red when under 75% or 2 hours or less left to miss,
 * amber at 3 hours or less, otherwise the accent.
 */

export type Tone = "bad" | "warn" | "ok";

export function attendanceTone(percent: number | null, leftHours: number | null, over = false): Tone {
  if (over || (percent !== null && percent < 75) || (leftHours !== null && leftHours <= 2)) return "bad";
  if (leftHours !== null && leftHours <= 3) return "warn";
  return "ok";
}

/** "3 h left to miss", "1.5 h left to miss". */
export const leftLabel = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h left to miss`;
