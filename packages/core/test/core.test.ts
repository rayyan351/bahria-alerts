import { describe, expect, it } from "vitest";
import {
  describeEvent, diffAttendance, diffItems, diffResults, formatDeadline, formatTimeLeft, keyResults, planReminders,
  type ObservedItem, type StoredItem,
} from "../src/index.js";

const D = (iso: string) => new Date(iso);

const obs = (over: Partial<ObservedItem> = {}): ObservedItem => ({
  type: "assignment", key: "1::lab 01#1", title: "Lab 01", matchHint: "1",
  deadlineAt: D("2026-11-20T23:55:00+05:00"),
  data: { number: "1", fileName: "lab01.docx", solutionFileName: null, extension: null },
  viewerSubmitted: false, ...over,
});

const stored = (item: ObservedItem, over: Partial<StoredItem> = {}): StoredItem => ({
  id: `id-${item.key}`, type: item.type, key: item.key, title: item.title, matchHint: item.matchHint,
  deadlineAt: item.deadlineAt, data: item.data, missingCount: 0, removedAt: null, ...over,
});

const kinds = (r: { events: { kind: string }[] }) => r.events.map((e) => e.kind);

describe("diffItems", () => {
  it("baseline saves everything and reports nothing", () => {
    const r = diffItems([], [obs(), obs({ key: "2::lab 02#1", title: "Lab 02", matchHint: "2" })], { baseline: true });
    expect(r.inserts).toHaveLength(2);
    expect(r.events).toEqual([]);
  });

  it("reports nothing when nothing changed", () => {
    const item = obs();
    const r = diffItems([stored(item)], [obs()], { baseline: false });
    expect(r.events).toEqual([]);
    expect(r.updates).toHaveLength(1);
    expect(r.inserts).toEqual([]);
  });

  it("reports a new assignment with its deadline", () => {
    const r = diffItems([stored(obs())], [obs(), obs({ key: "2::lab 02#1", title: "Lab 02", matchHint: "2" })], { baseline: false });
    expect(kinds(r)).toEqual(["item_created"]);
    expect(r.events[0]!.payload).toMatchObject({ title: "Lab 02", itemType: "assignment", deadline: "2026-11-20T18:55:00.000Z" });
  });

  it("reports a deadline change with old and new values", () => {
    const next = obs({ deadlineAt: D("2026-11-25T23:55:00+05:00"), data: { ...obs().data, extension: { label: "Extended", missingOnly: false } } });
    const r = diffItems([stored(obs())], [next], { baseline: false });
    expect(kinds(r)).toEqual(["deadline_changed"]);
    expect(r.events[0]!.payload).toMatchObject({ from: "2026-11-20T18:55:00.000Z", to: "2026-11-25T18:55:00.000Z", extension: { missingOnly: false } });
  });

  it("treats the same instant in another offset as unchanged", () => {
    const r = diffItems([stored(obs({ deadlineAt: D("2026-11-20T18:55:00Z") }))], [obs()], { baseline: false });
    expect(r.events).toEqual([]);
  });

  it("reports a re-uploaded file and a released solution", () => {
    const next = obs({ data: { ...obs().data, fileName: "lab01-UPDATED.docx", solutionFileName: "lab01-solution.pdf" } });
    expect(kinds(diffItems([stored(obs())], [next], { baseline: false }))).toEqual(["file_changed", "solution_released"]);
  });

  it("recognises a renamed item by its number instead of reporting remove + new", () => {
    const renamed = obs({ key: "1::lab 01 (arrays)#1", title: "Lab 01 (Arrays)" });
    const r = diffItems([stored(obs())], [renamed], { baseline: false });
    expect(r.events).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(r.misses).toEqual([]);
    expect(r.updates[0]).toMatchObject({ id: "id-1::lab 01#1", item: { key: "1::lab 01 (arrays)#1" } });
  });

  it("does not guess a rename when several items share a number", () => {
    const a = obs({ key: "8::mid#1", title: "Mid", matchHint: "8" });
    const b = obs({ key: "8::mid#2", title: "Mid", matchHint: "8" });
    const r = diffItems([stored(a), stored(b)], [obs({ key: "8::mid exam#1", title: "Mid Exam", matchHint: "8" })], { baseline: false });
    expect(r.inserts).toHaveLength(1);
    expect(r.misses).toHaveLength(2);
  });

  it("only removes an item after two misses in a row", () => {
    const first = diffItems([stored(obs())], [], { baseline: false });
    expect(first.misses).toEqual([{ id: "id-1::lab 01#1", missingCount: 1, removed: false }]);
    expect(first.events).toEqual([]);

    const second = diffItems([stored(obs(), { missingCount: 1 })], [], { baseline: false });
    expect(second.misses[0]).toMatchObject({ missingCount: 2, removed: true });
    expect(kinds(second)).toEqual(["item_removed"]);
  });

  it("stays quiet about items that were already removed", () => {
    const r = diffItems([stored(obs(), { missingCount: 2, removedAt: D("2026-11-01T00:00:00Z") })], [], { baseline: false });
    expect(r.misses).toEqual([]);
    expect(r.events).toEqual([]);
  });

  it("announces an item again if it comes back after removal", () => {
    const r = diffItems([stored(obs(), { missingCount: 2, removedAt: D("2026-11-01T00:00:00Z") })], [obs()], { baseline: false });
    expect(kinds(r)).toEqual(["item_created"]);
    expect(r.updates).toHaveLength(1);
  });

  it("reports only the newly added lecture files", () => {
    const lecture = (files: string[]) => obs({ type: "lecture", key: "2::searching#1", title: "Searching", matchHint: "2", deadlineAt: null, data: { week: "2", fileNames: files } });
    const r = diffItems([stored(lecture(["a.pptx"]))], [lecture(["a.pptx", "b.pdf"])], { baseline: false });
    expect(r.events).toEqual([{ kind: "files_added", itemKey: "2::searching#1", payload: { itemType: "lecture", title: "Searching", week: "2", fileNames: ["b.pdf"] } }]);
  });

  it("the LMS dropping file names (17 Nov 2026) sends nothing on the switch-over", () => {
    const before = obs({ data: { number: "1", fileName: "lab01.docx", solutionFileName: "lab01-sol.pdf", extension: null } });
    const after = obs({ data: { number: "1", fileName: null, solutionFileName: null, hasFile: true, hasSolution: true, extension: null } });
    expect(diffItems([stored(before)], [after], { baseline: false }).events).toEqual([]);
    const week = (data: Record<string, unknown>) => obs({ type: "lecture", key: "2::searching#1", title: "Searching", matchHint: "2", deadlineAt: null, data });
    expect(diffItems([stored(week({ week: "2", fileNames: ["a.pptx", "b.pdf"] }))], [week({ week: "2", fileNames: [], fileCount: 2 })], { baseline: false }).events).toEqual([]);
  });

  it("without file names, a solution link appearing and more lecture files are still news", () => {
    const a = (hasSolution: boolean) => obs({ data: { number: "1", fileName: null, solutionFileName: null, hasFile: true, hasSolution, extension: null } });
    expect(kinds(diffItems([stored(a(false))], [a(true)], { baseline: false }))).toEqual(["solution_released"]);
    expect(diffItems([stored(a(true))], [a(true)], { baseline: false }).events).toEqual([]);

    const quiz = (hasQuizFile: boolean) => obs({ type: "quiz", key: "1::quiz 1#1", title: "Quiz 1", deadlineAt: null, data: { number: "1", quizFileName: null, solutionFileName: null, hasQuizFile, hasSolution: false } });
    expect(kinds(diffItems([stored(quiz(false))], [quiz(true)], { baseline: false }))).toEqual(["file_changed"]);

    const week = (fileCount: number) => obs({ type: "lecture", key: "2::searching#1", title: "Searching", matchHint: "2", deadlineAt: null, data: { week: "2", fileNames: [], fileCount } });
    expect(diffItems([stored(week(1))], [week(3)], { baseline: false }).events).toEqual([
      { kind: "files_added", itemKey: "2::searching#1", payload: { itemType: "lecture", title: "Searching", week: "2", fileNames: [], count: 2 } },
    ]);
    expect(diffItems([stored(week(3))], [week(2)], { baseline: false }).events).toEqual([]); // a file taken down is silent
    const line = describeEvent({ kind: "files_added", payload: { itemType: "lecture", title: "Searching", week: "2", fileNames: [], count: 2, courseTitle: "DSA" } }, { now: D("2026-11-17T10:00:00Z"), attendanceWarnBelow: 75 });
    expect(line).toMatchObject({ label: "New lecture files", headline: "Week 2: Searching", detail: "2 new files" });
  });

  it("removing a lecture or quiz is silent", () => {
    const lecture = obs({ type: "lecture", key: "1::x#1", deadlineAt: null, data: { fileNames: [] } });
    expect(diffItems([stored(lecture, { missingCount: 1 })], [], { baseline: false }).events).toEqual([]);
  });
});

describe("planReminders", () => {
  const now = D("2026-11-15T10:00:00+05:00");
  const item = (deadline: string, firstSeen = "2026-11-10T10:00:00+05:00") => ({ id: "a1", title: "Lab 09", deadlineAt: D(deadline), firstSeenAt: D(firstSeen) });

  it("24h reminder between 3 and 24 hours before", () => {
    const [r] = planReminders([item("2026-11-15T23:55:00+05:00")], now);
    expect(r).toMatchObject({ kind: "reminder_24h", itemId: "a1", dedupeKey: "reminder_24h:a1:2026-11-15T18:55:00.000Z" });
  });

  it("3h reminder inside the last 3 hours", () => {
    expect(planReminders([item("2026-11-15T12:45:00+05:00")], now)[0]?.kind).toBe("reminder_3h");
  });

  it("nothing for far-away, past or missing deadlines", () => {
    expect(planReminders([item("2026-11-20T10:00:00+05:00"), item("2026-11-15T09:00:00+05:00"), { ...item("2026-11-15T12:00:00+05:00"), deadlineAt: null }], now)).toEqual([]);
  });

  it("no reminder right after the item was first seen", () => {
    expect(planReminders([item("2026-11-15T23:55:00+05:00", "2026-11-15T08:00:00+05:00")], now)).toEqual([]);
    expect(planReminders([item("2026-11-15T12:00:00+05:00", "2026-11-15T09:30:00+05:00")], now)).toEqual([]);
  });

  it("a moved deadline gets a fresh dedupe key", () => {
    const a = planReminders([item("2026-11-15T23:55:00+05:00")], now)[0]!;
    const b = planReminders([item("2026-11-16T08:00:00+05:00")], now)[0]!;
    expect(a.dedupeKey).not.toBe(b.dedupeKey);
  });
});

describe("personal diffs", () => {
  const row = (present: number, absent: number) => ({ courseCode: "CSC 221", courseTitle: "DSA", offeredCourseTitle: "DSA", creditHours: 3, classSection: "", presentHours: present, absentHours: absent, totalHours: present + absent, percentage: 80 });

  it("attendance marked present", () => {
    const [e] = diffAttendance([row(20, 5)], [row(23, 5)], { baseline: false });
    expect(e).toMatchObject({ kind: "attendance_marked", payload: { presentDelta: 3, absentDelta: 0, totalHours: 28 } });
  });

  it("attendance marked absent", () => {
    expect(diffAttendance([row(20, 5)], [row(20, 8)], { baseline: false })[0]!.payload).toMatchObject({ presentDelta: 0, absentDelta: 3 });
  });

  it("no attendance event when unchanged or on baseline", () => {
    expect(diffAttendance([row(20, 5)], [row(20, 5)], { baseline: false })).toEqual([]);
    expect(diffAttendance([], [row(20, 5)], { baseline: true })).toEqual([]);
  });

  it("result posted when a grade appears", () => {
    const res = (grade: string | null) => keyResults([{ tableIndex: 0, courseCode: "CSC 221", courseTitle: "DSA", creditHours: 3, grade, gradePoints: null }]);
    expect(diffResults(res(null), res("A-"), { baseline: false })).toEqual([{ kind: "result_posted", payload: { courseCode: "CSC 221", courseTitle: "DSA", grade: "A-", previousGrade: null } }]);
    expect(diffResults(res("A-"), res("A-"), { baseline: false })).toEqual([]);
    expect(diffResults([], res("A-"), { baseline: true })).toEqual([]);
  });

  it("keeps a retaken course distinct", () => {
    const r = { tableIndex: 0, courseCode: "CSC 113", courseTitle: "CP", creditHours: 3, grade: "F", gradePoints: 0 };
    expect(keyResults([r, { ...r, tableIndex: 2, grade: null }]).map((x) => x.resultKey)).toEqual(["CSC 113#1", "CSC 113#2"]);
  });
});

describe("format", () => {
  it("formats in Pakistan time", () => {
    expect(formatDeadline(D("2026-11-15T23:55:00+05:00"))).toBe("Sun 15 Nov, 11:55 pm");
    expect(formatDeadline(D("2026-11-16T07:45:00Z"))).toBe("Mon 16 Nov, 12:45 pm");
  });

  it("shows a 12:00 am deadline as the end of the previous day", () => {
    expect(formatDeadline(D("2026-10-18T00:00:00+05:00"))).toBe("Sat 17 Oct, midnight (end of day)");
  });

  it("time left", () => {
    const now = D("2026-11-15T10:00:00+05:00");
    expect(formatTimeLeft(D("2026-11-15T10:40:00+05:00"), now)).toBe("in 40 minutes");
    expect(formatTimeLeft(D("2026-11-15T23:55:00+05:00"), now)).toBe("in 14 hours");
    expect(formatTimeLeft(D("2026-11-20T10:00:00+05:00"), now)).toBe("in 5 days");
  });
});
