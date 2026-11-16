import type { CmsAttendanceRow, CmsResultRow } from "@bahria-alerts/portal-client";
import { attendanceOutlook, type CourseSchedule } from "./attendance.js";

export interface AttendanceSnapshot {
  courseCode: string;
  courseTitle: string;
  presentHours: number;
  absentHours: number;
  totalHours: number;
  percentage: number | null;
}

export interface PersonalEvent {
  kind: "attendance_marked" | "result_posted";
  payload: Record<string, unknown>;
}

/**
 * Attendance was marked when a course's total hours went up. With the course's schedule, the alert
 * also says where the student stands for the semester (hours allowed, used, left).
 */
export function diffAttendance(
  prev: AttendanceSnapshot[],
  next: CmsAttendanceRow[],
  opts: { baseline: boolean; schedules?: Map<string, CourseSchedule | null> },
): PersonalEvent[] {
  if (opts.baseline) return [];
  const before = new Map(prev.map((p) => [p.courseCode, p]));
  const events: PersonalEvent[] = [];
  for (const row of next) {
    const old = before.get(row.courseCode);
    const oldTotal = old?.totalHours ?? 0;
    if (row.totalHours <= oldTotal) continue;
    const outlook = attendanceOutlook(row, opts.schedules?.get(row.courseCode) ?? null);
    const semester =
      outlook.allowedAbsentHours === null
        ? {}
        : { allowedAbsentHours: outlook.allowedAbsentHours, leftHours: outlook.leftHours, classesLeft: outlook.classesLeft, overByHours: outlook.overByHours };
    events.push({
      kind: "attendance_marked",
      payload: {
        courseCode: row.courseCode,
        courseTitle: row.courseTitle,
        presentDelta: row.presentHours - (old?.presentHours ?? 0),
        absentDelta: row.absentHours - (old?.absentHours ?? 0),
        presentHours: row.presentHours,
        absentHours: row.absentHours,
        totalHours: row.totalHours,
        percentage: row.percentage,
        ...semester,
      },
    });
  }
  return events;
}

export interface ResultSnapshot {
  resultKey: string;
  courseCode: string;
  courseTitle: string;
  grade: string | null;
}

/** Keys results by course code and how many times that code has appeared, so retakes stay distinct. */
export function keyResults(rows: CmsResultRow[]): ResultSnapshot[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = (seen.get(r.courseCode) ?? 0) + 1;
    seen.set(r.courseCode, n);
    return { resultKey: `${r.courseCode}#${n}`, courseCode: r.courseCode, courseTitle: r.courseTitle, grade: r.grade };
  });
}

/** A result was posted when a grade appears where there was none (or changes). */
export function diffResults(prev: ResultSnapshot[], next: ResultSnapshot[], opts: { baseline: boolean }): PersonalEvent[] {
  if (opts.baseline) return [];
  const before = new Map(prev.map((p) => [p.resultKey, p]));
  const events: PersonalEvent[] = [];
  for (const row of next) {
    const oldGrade = before.get(row.resultKey)?.grade ?? null;
    if (row.grade === null || row.grade === oldGrade) continue;
    events.push({
      kind: "result_posted",
      payload: { courseCode: row.courseCode, courseTitle: row.courseTitle, grade: row.grade, previousGrade: oldGrade },
    });
  }
  return events;
}
