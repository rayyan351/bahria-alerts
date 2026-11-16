import { describe, expect, it } from "vitest";
import { attendanceOutlook, formatHours, lmsButtonLabel, lmsPageFor } from "../src/index.js";

describe("attendanceOutlook (75% rule)", () => {
  it("counts the hours you can still miss, rounded down to half hours", () => {
    // 27 of 30: absent x more while 27 / (30 + x) >= 0.75  =>  x <= 6
    expect(attendanceOutlook(27, 30)).toEqual({ percent: 90, state: "safe", canMissHours: 6, needHours: 0 });
    // 30 of 36: 30 / 0.75 - 36 = 4  => safe; 22.5 of 28.5: 30 - 28.5 = 1.5 => edge
    expect(attendanceOutlook(30, 36).canMissHours).toBe(4);
    expect(attendanceOutlook(22.5, 28.5)).toMatchObject({ state: "edge", canMissHours: 1.5 });
  });

  it("exactly at 75% is allowed but on the edge", () => {
    expect(attendanceOutlook(15, 20)).toEqual({ percent: 75, state: "edge", canMissHours: 0, needHours: 0 });
  });

  it("below 75%: the hours to attend in a row to get back, rounded up", () => {
    // 19.5 of 27: (0.75 * 27 - 19.5) / 0.25 = 3
    expect(attendanceOutlook(19.5, 27)).toEqual({ percent: 72.2, state: "short", canMissHours: 0, needHours: 3 });
    // 10 of 15: (11.25 - 10) / 0.25 = 5
    expect(attendanceOutlook(10, 15).needHours).toBe(5);
    // 20 of 27: (20.25 - 20) / 0.25 = 1
    expect(attendanceOutlook(20, 27).needHours).toBe(1);
  });

  it("never rounds a shortfall up to 75%", () => {
    const o = attendanceOutlook(74.96, 100);
    expect(o.percent).toBe(74.9);
    expect(o.state).toBe("short");
  });

  it("no hours yet, or impossible numbers from the portal", () => {
    expect(attendanceOutlook(0, 0)).toEqual({ percent: null, state: "none", canMissHours: 0, needHours: 0 });
    expect(attendanceOutlook(5, 3).percent).toBe(100); // present never counts above total
    expect(attendanceOutlook(-1, 4)).toMatchObject({ percent: 0, state: "short", needHours: 12 });
  });

  it("formats hours in words", () => {
    expect(formatHours(1)).toBe("1 hour");
    expect(formatHours(1.5)).toBe("1.5 hours");
    expect(formatHours(6)).toBe("6 hours");
  });
});

describe("LMS links for alerts", () => {
  it("maps each alert to the course page that holds it", () => {
    expect(lmsPageFor("item_created", "assignment")).toBe("assignments");
    expect(lmsPageFor("item_created", "quiz")).toBe("quizzes");
    expect(lmsPageFor("item_created", "lecture")).toBe("lectureNotes");
    expect(lmsPageFor("files_added", undefined)).toBe("lectureNotes");
    expect(lmsPageFor("reminder_3h", null)).toBe("assignments");
    expect(lmsPageFor("deadline_changed", null)).toBe("assignments");
    expect(lmsPageFor("solution_released", "quiz")).toBe("quizzes");
  });

  it("offers no link where there is nothing to open", () => {
    for (const kind of ["item_removed", "attendance_marked", "result_posted", "survey_lock", "account_paused"]) expect(lmsPageFor(kind, null)).toBeNull();
    expect(lmsPageFor("item_removed", "assignment")).toBeNull();
    expect(lmsPageFor("item_created", "announcement")).toBeNull();
  });

  it('says "Submit" only while an assignment is open and not submitted', () => {
    const now = new Date("2026-11-16T10:00:00Z");
    const later = new Date("2026-11-17T10:00:00Z");
    const earlier = new Date("2026-11-15T10:00:00Z");
    expect(lmsButtonLabel("assignments", { kind: "reminder_3h", submitted: false, deadline: later, now })).toBe("Submit on LMS");
    expect(lmsButtonLabel("assignments", { kind: "item_created", submitted: false, deadline: null, now })).toBe("Submit on LMS");
    expect(lmsButtonLabel("assignments", { kind: "reminder_3h", submitted: true, deadline: later, now })).toBe("Open on LMS");
    expect(lmsButtonLabel("assignments", { kind: "item_created", submitted: false, deadline: earlier, now })).toBe("Open on LMS");
    expect(lmsButtonLabel("assignments", { kind: "solution_released", submitted: false, deadline: later, now })).toBe("See the solution");
    expect(lmsButtonLabel("lectureNotes", { kind: "files_added", submitted: false, deadline: null, now })).toBe("Open lecture notes");
  });
});
