import {
  ATTENDANCE_MIN_PERCENT, attendanceOutlook, scheduleFromCredits, SEMESTER_WEEKS, type AttendanceOutlook, type AttendanceState, type CourseSchedule,
} from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { eq } from "drizzle-orm";
import type { WebDeps } from "./deps.js";

const { attendanceSnapshots, portalAccounts } = schema;

export interface CourseAttendance extends AttendanceOutlook {
  code: string;
  title: string;
  presentHours: number;
  totalHours: number;
  /** How often the course meets; null when unknown. */
  weeklyHours: number | null;
  /** `timetable` (read from the CMS), `credits` (estimated from credit hours), or null. */
  scheduleSource: CourseSchedule["source"] | null;
}

export interface Attendance {
  minPercent: number;
  semesterWeeks: number;
  /** When the checker last read this student's CMS attendance. Null before their first check. */
  checkedAt: string | null;
  /** Courses needing attention first: over the allowance, then close to it, then the rest. */
  courses: CourseAttendance[];
  counts: Record<AttendanceState, number>;
}

const ORDER: Record<AttendanceState, number> = { over: 0, edge: 1, safe: 2, unknown: 3 };

function scheduleOf(r: typeof attendanceSnapshots.$inferSelect): CourseSchedule | null {
  if (r.weeklyHours && (r.scheduleSource === "timetable" || r.scheduleSource === "credits")) {
    return { weeklyHours: r.weeklyHours, sessionHours: r.sessionHours, source: r.scheduleSource };
  }
  // Rows saved before schedules existed: estimate from credit hours when we have them.
  return r.creditHours ? scheduleFromCredits(r.creditHours, r.courseTitle) : null;
}

/** One student's own attendance, as the checker last read it from their CMS. Personal: never shared. */
export async function getAttendance(deps: WebDeps, userId: string): Promise<Attendance> {
  const [rows, [account]] = await Promise.all([
    deps.db.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId)),
    deps.db.select({ lastCheckedAt: portalAccounts.lastCheckedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId)),
  ]);

  const courses = rows
    .map((r): CourseAttendance => {
      const schedule = scheduleOf(r);
      return {
        code: r.courseCode, title: r.courseTitle, presentHours: r.presentHours, totalHours: r.totalHours,
        weeklyHours: schedule?.weeklyHours ?? null, scheduleSource: schedule?.source ?? null,
        ...attendanceOutlook(r, schedule),
      };
    })
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.leftHours ?? 1e9) - (b.leftHours ?? 1e9) || a.title.localeCompare(b.title));

  const counts: Record<AttendanceState, number> = { safe: 0, edge: 0, over: 0, unknown: 0 };
  for (const c of courses) counts[c.state] += 1;

  const newest = rows.reduce<Date | null>((m, r) => (!m || r.updatedAt > m ? r.updatedAt : m), null);
  const checkedAt = account?.lastCheckedAt ?? newest;
  return { minPercent: ATTENDANCE_MIN_PERCENT, semesterWeeks: SEMESTER_WEEKS, checkedAt: checkedAt?.toISOString() ?? null, courses, counts };
}
