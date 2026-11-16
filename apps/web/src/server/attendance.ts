import { ATTENDANCE_MIN_PERCENT, attendanceOutlook, type AttendanceOutlook, type AttendanceState } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { eq } from "drizzle-orm";
import type { WebDeps } from "./deps.js";

const { attendanceSnapshots, portalAccounts } = schema;

export interface CourseAttendance extends AttendanceOutlook {
  code: string;
  title: string;
  presentHours: number;
  absentHours: number;
  totalHours: number;
}

export interface Attendance {
  minPercent: number;
  /** When the checker last read this student's CMS attendance page. Null before their first check. */
  checkedAt: string | null;
  /** Courses needing attention first: below the minimum, then close to it, then the rest; lowest first. */
  courses: CourseAttendance[];
  counts: Record<AttendanceState, number>;
}

const ORDER: Record<AttendanceState, number> = { short: 0, edge: 1, safe: 2, none: 3 };

/** One student's own attendance, as the checker last read it from their CMS. Personal: never shared. */
export async function getAttendance(deps: WebDeps, userId: string): Promise<Attendance> {
  const [rows, [account]] = await Promise.all([
    deps.db.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId)),
    deps.db.select({ lastCheckedAt: portalAccounts.lastCheckedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId)),
  ]);

  const courses = rows
    .map((r) => ({
      code: r.courseCode, title: r.courseTitle, presentHours: r.presentHours, absentHours: r.absentHours, totalHours: r.totalHours,
      ...attendanceOutlook(r.presentHours, r.totalHours),
    }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.percent ?? 101) - (b.percent ?? 101) || a.title.localeCompare(b.title));

  const counts: Record<AttendanceState, number> = { safe: 0, edge: 0, short: 0, none: 0 };
  for (const c of courses) counts[c.state] += 1;

  const newest = rows.reduce<Date | null>((m, r) => (!m || r.updatedAt > m ? r.updatedAt : m), null);
  const checkedAt = account?.lastCheckedAt ?? newest;
  return { minPercent: ATTENDANCE_MIN_PERCENT, checkedAt: checkedAt?.toISOString() ?? null, courses, counts };
}
