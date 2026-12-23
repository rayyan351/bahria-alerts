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
  kind: "attendance_marked" | "result_posted" | "gpa_posted" | "seating_plan" | "community_hours";
  payload: Record<string, unknown>;
}

/** How a course's hours moved between two reads of the CMS. */
export interface AttendanceChange {
  /** Hours of newly marked classes. */
  markedPresent: number;
  markedAbsent: number;
  /** Hours whose mark the teacher switched (a correction): absent to present, and present to absent. */
  toPresent: number;
  toAbsent: number;
  /** Hours taken off the record altogether. */
  removedHours: number;
}

const EPS = 1e-6;
const round = (h: number) => Math.round(h * 100) / 100;

/**
 * Splits raw present/absent changes into new marks and corrections, reading as little correction into
 * them as possible: +2 present and -2 absent is 2 hours switched to present (total unchanged), while
 * +4 present and -2 absent is 2 hours switched plus a new 2-hour class marked present.
 */
export function splitAttendanceChange(presentDelta: number, absentDelta: number): AttendanceChange {
  const toPresent = presentDelta > EPS && absentDelta < -EPS ? Math.min(presentDelta, -absentDelta) : 0;
  const toAbsent = absentDelta > EPS && presentDelta < -EPS ? Math.min(absentDelta, -presentDelta) : 0;
  const present = presentDelta - toPresent + toAbsent;
  const absent = absentDelta + toPresent - toAbsent;
  const pos = (h: number) => (h > EPS ? round(h) : 0);
  return { markedPresent: pos(present), markedAbsent: pos(absent), toPresent: round(toPresent), toAbsent: round(toAbsent), removedHours: round(pos(-present) + pos(-absent)) };
}

/** The change an attendance alert describes. Alerts from before corrections existed only ever added hours. */
export function attendanceChangeOf(payload: Record<string, unknown>): AttendanceChange {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  if (typeof payload.markedPresent === "number" || typeof payload.markedAbsent === "number") {
    return {
      markedPresent: num(payload.markedPresent), markedAbsent: num(payload.markedAbsent),
      toPresent: num(payload.toPresent), toAbsent: num(payload.toAbsent), removedHours: num(payload.removedHours),
    };
  }
  return splitAttendanceChange(num(payload.presentDelta), num(payload.absentDelta));
}

/**
 * An alert when a class is marked (new hours) or a mark is corrected (hours switched between present
 * and absent, which leaves the total unchanged). Without the correction alerts, a student's last word
 * could stay "you've used all your allowance" after the teacher fixed the mark.
 *
 * Hours that merely disappear, with nothing marked or switched, send nothing: that looks the same as a
 * CMS hiccup, and the snapshot still takes the new numbers. With the course's schedule, the alert also
 * says where the student stands for the semester (hours allowed, used, left).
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
    const presentDelta = round(row.presentHours - (old?.presentHours ?? 0));
    const absentDelta = round(row.absentHours - (old?.absentHours ?? 0));
    const change = splitAttendanceChange(presentDelta, absentDelta);
    if (change.markedPresent + change.markedAbsent + change.toPresent + change.toAbsent <= 0) continue;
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
        presentDelta,
        absentDelta,
        ...change,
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
