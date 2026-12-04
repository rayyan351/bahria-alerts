import { describe, expect, it } from "vitest";
import { markEventOf, markFor, nextAfterClassCheck, nextClassDay, nextPersonalCheckAt, pktDay, sittingsOn, type ClassSlot } from "../src/index.js";

// Times are Pakistan time (UTC+5). Mon 16 Nov 2026.
const at = (iso: string) => new Date(`${iso}+05:00`);
const slot = (weekDay: number, start: string, minutes: number, courseCode: string | null, courseTitle = courseCode ?? "?", room: string | null = "E-1"): ClassSlot => {
  const [h, m] = start.split(":").map(Number);
  return { weekDay, startMinute: h! * 60 + m!, minutes, courseCode, courseTitle, room };
};

// The owner's Monday: DSA Lab 8:30-11:30, Linear Algebra 11:30-12:30 + 12:30-1:30. Thursday: LA 11:30-12:30.
const slots = [slot(1, "11:30", 60, "GSC 121", "Linear Algebra"), slot(1, "08:30", 180, "CSL 221", "DSA Lab"), slot(1, "12:30", 60, "GSC 121", "Linear Algebra"), slot(4, "11:30", 60, "GSC 121", "Linear Algebra")];

describe("the student's day", () => {
  it("a correction re-splits a class that was marked, but never marks one by itself", () => {
    const la = sittingsOn(slots, 1).find((s) => s.startMinute === 11 * 60 + 30)!;
    const todays = sittingsOn(slots, 1);
    const midnight = at("2026-11-16T00:00:00");
    const absent = { courseCode: "GSC 121", createdAt: at("2026-11-16T12:45:00"), presentDelta: 0, absentDelta: 1 };
    const fixed = { courseCode: "GSC 121", createdAt: at("2026-11-16T12:50:00"), presentDelta: 0, absentDelta: 0, toPresent: 1 };
    expect(markFor(la, todays, [absent, fixed], midnight)).toEqual({ state: "present", presentHours: 1, absentHours: 0 });
    expect(markFor(la, todays, [fixed], midnight).state).toBe("unmarked");
    expect(markEventOf({ courseCode: "GSC 121", presentDelta: 1, absentDelta: -1, markedPresent: 0, markedAbsent: 0, toPresent: 1, toAbsent: 0 }, midnight))
      .toMatchObject({ presentDelta: 0, absentDelta: 0, toPresent: 1 });
    expect(markEventOf({ courseCode: "GSC 121", presentDelta: 1, absentDelta: 0 }, midnight)).toMatchObject({ presentDelta: 1, absentDelta: 0, toPresent: 0 });
  });

  it("knows the Pakistan weekday and minute, whatever the server's zone", () => {
    expect(pktDay(at("2026-11-16T00:10:00"))).toMatchObject({ weekDay: 1, minute: 10 });
    expect(pktDay(at("2026-11-15T23:50:00"))).toMatchObject({ weekDay: 7, minute: 23 * 60 + 50 });
    expect(pktDay(at("2026-11-16T09:00:00")).midnight.toISOString()).toBe("2026-11-15T19:00:00.000Z");
  });

  it("joins back-to-back slots of one course into one class, in time order", () => {
    expect(sittingsOn(slots, 1).map((s) => [s.courseTitle, s.startMinute / 60, s.endMinute / 60])).toEqual([
      ["DSA Lab", 8.5, 11.5],
      ["Linear Algebra", 11.5, 13.5],
    ]);
    expect(sittingsOn(slots, 6)).toEqual([]);
  });

  it("finds the next day with classes", () => {
    expect(nextClassDay(slots, at("2026-11-16T15:00:00"))).toMatchObject({ daysAhead: 3, weekDay: 4 });
    expect(nextClassDay(slots, at("2026-11-20T15:00:00"))).toMatchObject({ daysAhead: 3, weekDay: 1 }); // Fri -> Mon
    expect(nextClassDay([], at("2026-11-16T15:00:00"))).toBeNull();
  });
});

describe("was today's class marked?", () => {
  const { midnight } = pktDay(at("2026-11-16T12:00:00"));
  const todays = sittingsOn(slots, 1);
  const [lab, la] = todays as [any, any];
  const ev = (courseCode: string, time: string, presentDelta: number, absentDelta = 0) => ({ courseCode, createdAt: at(`2026-11-16T${time}:00`), presentDelta, absentDelta });

  it("present, absent, or not yet: from attendance changes found after the class started", () => {
    expect(markFor(lab, todays, [ev("CSL 221", "11:45", 3)], midnight)).toEqual({ state: "present", presentHours: 3, absentHours: 0 });
    expect(markFor(la, todays, [ev("GSC 121", "14:00", 0, 2)], midnight)).toEqual({ state: "absent", presentHours: 0, absentHours: 2 });
    expect(markFor(la, todays, [ev("GSC 121", "14:00", 1, 1)], midnight).state).toBe("mixed");
    expect(markFor(la, todays, [ev("CSL 221", "14:00", 3)], midnight).state).toBe("unmarked");
  });

  it("a change found before the class started is an older class being marked, not this one", () => {
    expect(markFor(la, todays, [ev("GSC 121", "09:00", 1)], midnight).state).toBe("unmarked");
  });

  it("with two classes of one course in a day, a change goes to the latest one that had started", () => {
    const two = sittingsOn([slot(2, "09:00", 60, "X"), slot(2, "14:00", 60, "X")], 2);
    const tue = pktDay(at("2026-11-17T12:00:00")).midnight;
    const e = { courseCode: "X", createdAt: at("2026-11-17T15:30:00"), presentDelta: 1, absentDelta: 0 };
    expect(markFor(two[0]!, two, [e], tue).state).toBe("unmarked");
    expect(markFor(two[1]!, two, [e], tue).state).toBe("present");
  });
});

describe("checking soon after class", () => {
  it("is due 15 minutes after the next class ends, today or tomorrow", () => {
    expect(nextAfterClassCheck(slots, at("2026-11-16T09:00:00"))!.toISOString()).toBe(at("2026-11-16T11:45:00").toISOString());
    expect(nextAfterClassCheck(slots, at("2026-11-16T11:50:00"))!.toISOString()).toBe(at("2026-11-16T13:45:00").toISOString());
    expect(nextAfterClassCheck(slots, at("2026-11-16T16:00:00"))).toBeNull(); // nothing on Tuesday
    expect(nextAfterClassCheck(slots, at("2026-11-18T16:00:00"))!.toISOString()).toBe(at("2026-11-19T12:45:00").toISOString()); // Wed -> Thu
  });

  it("brings the next personal check forward, never back", () => {
    const now = at("2026-11-16T10:00:00");
    expect(nextPersonalCheckAt(now, at("2026-11-16T11:45:00")).toISOString()).toBe(at("2026-11-16T11:45:00").toISOString());
    expect(nextPersonalCheckAt(now, at("2026-11-16T15:00:00")).toISOString()).toBe(at("2026-11-16T12:00:00").toISOString());
    expect(nextPersonalCheckAt(now, null).toISOString()).toBe(at("2026-11-16T12:00:00").toISOString());
  });
});
