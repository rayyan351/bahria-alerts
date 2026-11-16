/*
 * Bahria's attendance rule, measured over the whole semester: a student must attend at least 75%
 * of a course's classes, so they may be absent for at most 25% of its hours across the 16 weeks.
 * A 3-hour-a-week course has 48 hours, so 12 hours may be missed (rule confirmed by the owner,
 * 16 Nov 2026). Weekly hours come from the student's CMS timetable; without it, from credit hours.
 */

/** At least this share of a course's hours must be attended. */
export const ATTENDANCE_MIN_PERCENT = 75;
/** Teaching weeks in a Bahria semester. */
export const SEMESTER_WEEKS = 16;

/** How often a course meets, which sets its absence allowance. */
export interface CourseSchedule {
  weeklyHours: number;
  /** Length of one sitting when every sitting is the same length; null when they differ or are unknown. */
  sessionHours: number | null;
  /** `timetable`: read from the CMS timetable. `credits`: estimated from credit hours. */
  source: "timetable" | "credits";
}

export interface TimetableSlot {
  weekDay: number;
  startMinute: number;
  minutes: number;
}

/**
 * A course's weekly hours from its timetable slots. Back-to-back slots on the same day are one
 * sitting (the CMS lists a 2-hour class as two 1-hour slots), so "classes left" counts real classes.
 */
export function scheduleFromSlots(slots: TimetableSlot[]): CourseSchedule | null {
  if (slots.length === 0) return null;
  const sorted = [...slots].sort((a, b) => a.weekDay - b.weekDay || a.startMinute - b.startMinute);
  const sittings: { day: number; end: number; minutes: number }[] = [];
  for (const s of sorted) {
    const last = sittings[sittings.length - 1];
    if (last && last.day === s.weekDay && s.startMinute <= last.end) {
      const end = Math.max(last.end, s.startMinute + s.minutes);
      last.minutes += end - last.end;
      last.end = end;
    } else {
      sittings.push({ day: s.weekDay, end: s.startMinute + s.minutes, minutes: s.minutes });
    }
  }
  const weeklyMinutes = sittings.reduce((sum, s) => sum + s.minutes, 0);
  const same = sittings.every((s) => s.minutes === sittings[0]!.minutes);
  return { weeklyHours: weeklyMinutes / 60, sessionHours: same ? sittings[0]!.minutes / 60 : null, source: "timetable" };
}

/**
 * The fallback when a course isn't on the timetable. At Bahria a theory course meets its credit
 * hours each week, and a lab meets 3 hours per credit in one sitting (both seen on the live
 * timetable, 16 Nov 2026).
 */
export function scheduleFromCredits(creditHours: number, title: string): CourseSchedule | null {
  if (!(creditHours > 0)) return null;
  const lab = /\blab\b/i.test(title);
  return lab
    ? { weeklyHours: creditHours * 3, sessionHours: creditHours * 3, source: "credits" }
    : { weeklyHours: creditHours, sessionHours: null, source: "credits" };
}

const norm = (s: string) => s.toLowerCase().replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/**
 * The timetable slots for one attendance row: same offered course title and class. If the class
 * name doesn't match (it is written differently somewhere), the title alone, but only when it is
 * unambiguous (one class group).
 */
export function slotsForCourse<T extends TimetableSlot & { courseTitle: string; className: string }>(
  row: { offeredCourseTitle: string; courseTitle: string; classSection: string },
  slots: T[],
): T[] {
  const title = norm(row.offeredCourseTitle || row.courseTitle);
  const byTitle = slots.filter((s) => norm(s.courseTitle) === title);
  const exact = byTitle.filter((s) => norm(s.className) === norm(row.classSection));
  if (exact.length > 0) return exact;
  return new Set(byTitle.map((s) => norm(s.className))).size === 1 ? byTitle : [];
}

/**
 * - `safe`: room to miss more than one week of classes.
 * - `edge`: a week of classes or less still allowed (possibly none).
 * - `over`: absent for more than the semester allows.
 * - `unknown`: we don't know how often the course meets, so only the hours so far are shown.
 */
export type AttendanceState = "safe" | "edge" | "over" | "unknown";

export interface AttendanceOutlook {
  state: AttendanceState;
  /** Attended so far, present / total, rounded DOWN to one decimal. Null before any class. */
  percentSoFar: number | null;
  /** All the course's hours this semester: weekly hours x 16. */
  semesterHours: number | null;
  /** 25% of the semester's hours. */
  allowedAbsentHours: number | null;
  absentHours: number;
  /** Allowance still unused, rounded DOWN to half hours. 0 when over. */
  leftHours: number | null;
  /** Whole classes they can still miss, when all classes are the same length. */
  classesLeft: number | null;
  /** How far past the allowance, when over. */
  overByHours: number | null;
}

const EPS = 1e-9;
const floorHalf = (h: number) => Math.max(0, Math.floor(h * 2 + EPS) / 2);

export function attendanceOutlook(
  hours: { presentHours: number; absentHours: number; totalHours: number },
  schedule: CourseSchedule | null,
  minPercent = ATTENDANCE_MIN_PERCENT,
): AttendanceOutlook {
  const present = Math.max(0, hours.presentHours);
  const absent = Math.max(0, hours.absentHours);
  const total = Math.max(present, hours.totalHours);
  const percentSoFar = total > 0 ? Math.floor((present / total) * 1000 + EPS) / 10 : null;
  const base = { percentSoFar, absentHours: absent };

  if (!schedule || !(schedule.weeklyHours > 0)) {
    return { ...base, state: "unknown", semesterHours: null, allowedAbsentHours: null, leftHours: null, classesLeft: null, overByHours: null };
  }
  const semesterHours = schedule.weeklyHours * SEMESTER_WEEKS;
  const allowed = (semesterHours * (100 - minPercent)) / 100;
  const raw = allowed - absent;
  if (raw < -EPS) {
    return { ...base, state: "over", semesterHours, allowedAbsentHours: allowed, leftHours: 0, classesLeft: 0, overByHours: -raw };
  }
  const leftHours = floorHalf(raw);
  const classesLeft = schedule.sessionHours ? Math.floor(raw / schedule.sessionHours + EPS) : null;
  const state = raw <= schedule.weeklyHours + EPS ? "edge" : "safe";
  return { ...base, state, semesterHours, allowedAbsentHours: allowed, leftHours, classesLeft, overByHours: null };
}

/** "1.5 hours", "1 hour", "12 hours". */
export function formatHours(h: number): string {
  const n = Number.isInteger(h) ? String(h) : h.toFixed(1);
  return `${n} ${h === 1 ? "hour" : "hours"}`;
}
