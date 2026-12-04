import { describe, expect, it } from "vitest";
import {
  attendanceOutlook, describeEvent, diffAttendance, formatHours, scheduleFromCredits, scheduleFromSlots, slotsForCourse, splitAttendanceChange,
} from "../src/index.js";

const h = (presentHours: number, absentHours: number) => ({ presentHours, absentHours, totalHours: presentHours + absentHours });
const weekly = (weeklyHours: number, sessionHours: number | null = null) => ({ weeklyHours, sessionHours, source: "timetable" as const });

describe("the semester rule: miss at most 25% of 16 weeks", () => {
  it("a 3-hour course allows 12 hours (the owner's example: Linear Algebra)", () => {
    const o = attendanceOutlook(h(27, 3), weekly(3));
    expect(o).toMatchObject({ state: "safe", semesterHours: 48, allowedAbsentHours: 12, absentHours: 3, leftHours: 9, percentSoFar: 90 });
  });

  it("a 2-hour course allows 8, a 3-hour lab 12", () => {
    expect(attendanceOutlook(h(10, 0), weekly(2)).allowedAbsentHours).toBe(8);
    expect(attendanceOutlook(h(9, 3), weekly(3, 3))).toMatchObject({ allowedAbsentHours: 12, leftHours: 9, classesLeft: 3 });
  });

  it("counts whole classes left only when every class is the same length", () => {
    expect(attendanceOutlook(h(20, 3), weekly(3, 1.5)).classesLeft).toBe(6);
    expect(attendanceOutlook(h(20, 3), weekly(3, null)).classesLeft).toBeNull();
  });

  it("a week of classes or less left is close to the limit; none left is too", () => {
    expect(attendanceOutlook(h(20, 10), weekly(3))).toMatchObject({ state: "edge", leftHours: 2 });
    expect(attendanceOutlook(h(24, 9), weekly(3, 3))).toMatchObject({ state: "edge", leftHours: 3, classesLeft: 1 }); // one lab left
    expect(attendanceOutlook(h(20, 12), weekly(3))).toMatchObject({ state: "edge", leftHours: 0, classesLeft: null });
    expect(attendanceOutlook(h(20, 8.5), weekly(3)).state).toBe("safe");
    // The owner's Civics example: 2 h a week, 32 h in the semester, 8 allowed, 4 missed, 4 left.
    expect(attendanceOutlook(h(16, 4), weekly(2))).toMatchObject({ state: "safe", semesterHours: 32, allowedAbsentHours: 8, leftHours: 4 });
  });

  it("past the allowance: over, by how much", () => {
    expect(attendanceOutlook(h(20, 13.5), weekly(3))).toMatchObject({ state: "over", leftHours: 0, classesLeft: 0, overByHours: 1.5 });
  });

  it("rounds what's left down to half hours, never up", () => {
    expect(attendanceOutlook(h(10, 1.75), weekly(3)).leftHours).toBe(10);
  });

  it("without a schedule: only the hours so far, no verdict", () => {
    expect(attendanceOutlook(h(0, 0), null)).toEqual({
      state: "unknown", percentSoFar: null, semesterHours: null, allowedAbsentHours: null, absentHours: 0, leftHours: null, classesLeft: null, overByHours: null,
    });
    expect(attendanceOutlook(h(74.96, 25.04), null).percentSoFar).toBe(74.9); // never rounds up to 75
  });

  it("formats hours in words", () => {
    expect([formatHours(1), formatHours(1.5), formatHours(12)]).toEqual(["1 hour", "1.5 hours", "12 hours"]);
  });
});

describe("weekly hours from the timetable", () => {
  const slot = (weekDay: number, start: number, minutes: number) => ({ weekDay, startMinute: start * 60, minutes });

  it("back-to-back slots on one day are one class", () => {
    // Linear Algebra: Mon 11:30-12:30 + 12:30-1:30, Thu 11:30-12:30  =>  3 h a week, classes of 2 h and 1 h
    expect(scheduleFromSlots([slot(1, 11.5, 60), slot(4, 11.5, 60), slot(1, 12.5, 60)])).toEqual({ weeklyHours: 3, sessionHours: null, source: "timetable" });
    expect(scheduleFromSlots([slot(1, 8.5, 180)])).toEqual({ weeklyHours: 3, sessionHours: 3, source: "timetable" });
    expect(scheduleFromSlots([slot(2, 10, 90), slot(4, 10, 90)])).toEqual({ weeklyHours: 3, sessionHours: 1.5, source: "timetable" });
    expect(scheduleFromSlots([])).toBeNull();
  });

  it("falls back to credit hours: theory meets its credits, a lab 3 hours per credit", () => {
    expect(scheduleFromCredits(3, "Linear Algebra")).toEqual({ weeklyHours: 3, sessionHours: null, source: "credits" });
    expect(scheduleFromCredits(1, "Data Structures & Algorithm Lab")).toEqual({ weeklyHours: 3, sessionHours: 3, source: "credits" });
    expect(scheduleFromCredits(0, "Anything")).toBeNull();
  });

  it("matches attendance rows to timetable classes by course title and class", () => {
    const s = (courseTitle: string, className: string) => ({ courseTitle, className, weekDay: 1, startMinute: 0, minutes: 60 });
    const slots = [s("Linear Algebra", "BS (AI)-3 (A) Morning"), s("Linear Algebra", "BS (AI)-3 (B) Morning"), s("Communication Skills", "BS (AI)-3 (A) Morning")];
    const row = (t: string, c: string) => ({ offeredCourseTitle: t, courseTitle: t, classSection: c });
    expect(slotsForCourse(row("Linear  algebra", "BS (AI)-3 (A) Morning"), slots)).toHaveLength(1);
    expect(slotsForCourse(row("Linear Algebra", "Something else"), slots)).toEqual([]); // two groups: ambiguous
    expect(slotsForCourse(row("Communication Skills", "written differently"), slots)).toHaveLength(1);
    expect(slotsForCourse(row("Not on the timetable", "BS (AI)-3 (A) Morning"), slots)).toEqual([]);
  });
});

describe("attendance alerts", () => {
  const now = new Date("2026-11-16T10:00:00Z");
  const row = (absentHours: number, presentHours = 20) => ({
    courseCode: "GSC 121", courseTitle: "Linear Algebra", offeredCourseTitle: "Linear Algebra", creditHours: 3, classSection: "A",
    presentHours, absentHours, totalHours: presentHours + absentHours, percentage: null,
  });
  const prev = [{ courseCode: "GSC 121", courseTitle: "Linear Algebra", presentHours: 20, absentHours: 3, totalHours: 23, percentage: null }];
  const schedules = new Map([["GSC 121", weekly(3)]]);

  it("say where you stand for the semester", () => {
    const [e] = diffAttendance(prev, [row(4.5)], { baseline: false, schedules });
    expect(e!.payload).toMatchObject({ absentDelta: 1.5, allowedAbsentHours: 12, leftHours: 7.5 });
    expect(describeEvent(e!, { now, attendanceWarnBelow: 75 }).detail).toBe("Missed 4.5 hours of the 12 hours allowed this semester. 7.5 hours left.");
  });

  it("warn when nothing is left, or the allowance is passed", () => {
    const [used] = diffAttendance(prev, [row(12)], { baseline: false, schedules });
    expect(describeEvent(used!, { now, attendanceWarnBelow: 75 })).toMatchObject({ tone: "bad", detail: expect.stringContaining("Don't miss any more classes") });
    const [over] = diffAttendance(prev, [row(13.5)], { baseline: false, schedules });
    expect(describeEvent(over!, { now, attendanceWarnBelow: 75 }).detail).toContain("more than the 12 hours allowed");
  });

  it("an old alert (raw deltas only) reads as before", () => {
    const line = describeEvent({ kind: "attendance_marked", payload: { courseTitle: "LA", presentDelta: 1.5, absentDelta: 0, presentHours: 27, totalHours: 30 } }, { now, attendanceWarnBelow: 75 });
    expect(line).toMatchObject({ label: "Marked present", headline: "+1.5 h present", tone: "good" });
  });

  it("without a schedule, just the hours (no misleading 75% verdict)", () => {
    const [e] = diffAttendance(prev, [row(4.5)], { baseline: false });
    expect(e!.payload).not.toHaveProperty("allowedAbsentHours");
    expect(describeEvent(e!, { now, attendanceWarnBelow: 75 }).detail).toBe("Now 20 h of 24.5 h.");
  });
});

describe("attendance corrections", () => {
  const now = new Date("2026-12-03T10:00:00Z");
  const opts = { now, attendanceWarnBelow: 75 };
  const coal = (presentHours: number, absentHours: number) => ({
    courseCode: "CEN 323", courseTitle: "Computer Organization & Assembly Language", offeredCourseTitle: "COAL", creditHours: 2, classSection: "A",
    presentHours, absentHours, totalHours: presentHours + absentHours, percentage: null,
  });
  const snap = (presentHours: number, absentHours: number) => ({ ...coal(presentHours, absentHours), percentage: null });
  const schedules = new Map([["CEN 323", weekly(2, 2)]]);

  it("split raw changes into new marks and switched marks, reading in as little correction as possible", () => {
    expect(splitAttendanceChange(2, 0)).toEqual({ markedPresent: 2, markedAbsent: 0, toPresent: 0, toAbsent: 0, removedHours: 0 });
    expect(splitAttendanceChange(2, -2)).toEqual({ markedPresent: 0, markedAbsent: 0, toPresent: 2, toAbsent: 0, removedHours: 0 });
    expect(splitAttendanceChange(-1.5, 1.5)).toEqual({ markedPresent: 0, markedAbsent: 0, toPresent: 0, toAbsent: 1.5, removedHours: 0 });
    expect(splitAttendanceChange(4, -2)).toEqual({ markedPresent: 2, markedAbsent: 0, toPresent: 2, toAbsent: 0, removedHours: 0 });
    expect(splitAttendanceChange(1, -3)).toEqual({ markedPresent: 0, markedAbsent: 0, toPresent: 1, toAbsent: 0, removedHours: 2 });
    expect(splitAttendanceChange(0.1 + 0.2 - 0.3, 0)).toEqual({ markedPresent: 0, markedAbsent: 0, toPresent: 0, toAbsent: 0, removedHours: 0 });
  });

  it("the live case (3 Dec 2026): 2 hours switched to present, total unchanged, now gets its own alert", () => {
    const [marked] = diffAttendance([snap(18, 6)], [coal(18, 8)], { baseline: false, schedules });
    expect(describeEvent(marked!, opts).detail).toBe("You've used all 8 hours you can miss this semester. Don't miss any more classes. ⚠️");

    const found = diffAttendance([snap(18, 8)], [coal(20, 6)], { baseline: false, schedules });
    expect(found).toHaveLength(1);
    expect(found[0]!.payload).toMatchObject({ presentDelta: 2, absentDelta: -2, markedPresent: 0, markedAbsent: 0, toPresent: 2, toAbsent: 0, leftHours: 2, classesLeft: 1 });
    expect(describeEvent(found[0]!, opts)).toMatchObject({
      icon: "✅", glyph: "present", tone: "good", label: "Attendance corrected", course: "Computer Organization & Assembly Language",
      headline: "2 h changed from absent to present", detail: "Missed 6 hours of the 8 hours allowed this semester. 2 hours (1 class) left.",
    });
  });

  it("a switch to absent is bad news", () => {
    const [e] = diffAttendance([snap(20, 2)], [coal(18, 4)], { baseline: false, schedules });
    expect(describeEvent(e!, opts)).toMatchObject({ icon: "❌", tone: "bad", label: "Attendance corrected", headline: "2 h changed from present to absent" });
  });

  it("a new class and a correction in one read are both told", () => {
    const [e] = diffAttendance([snap(18, 6)], [coal(22, 4)], { baseline: false, schedules });
    expect(describeEvent(e!, opts)).toMatchObject({ label: "Attendance updated", headline: "+2 h present, 2 h changed from absent to present", tone: "good" });
  });

  it("hours that only disappear send nothing (indistinguishable from a CMS hiccup)", () => {
    expect(diffAttendance([snap(20, 6)], [coal(18, 6)], { baseline: false, schedules })).toEqual([]);
    expect(diffAttendance([snap(20, 6)], [coal(20, 6)], { baseline: false, schedules })).toEqual([]);
  });
});
