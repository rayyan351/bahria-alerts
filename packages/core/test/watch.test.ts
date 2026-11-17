import { describe, expect, it } from "vitest";
import { classmatesToRead, pickScouts, watchGroups, type WatchSlot, type WatchStudent } from "../src/index.js";

// Times are Pakistan time (UTC+5). Mon 16 Nov 2026.
const at = (time: string) => new Date(`2026-11-16T${time}:00+05:00`);
const slot = (start: string, minutes: number, courseCode: string | null, offeredCourseId: string, room = "E-1"): WatchSlot => {
  const [h, m] = start.split(":").map(Number);
  return { weekDay: 1, startMinute: h! * 60 + m!, minutes, courseCode, courseTitle: courseCode ?? "?", room, offeredCourseId };
};
// Section A: Linear Algebra 11:30-12:30 together. Ali also has DSA Lab 8:30-11:30 (section A), Sara has it in another room.
const la = slot("11:30", 60, "GSC 121", "oc-la");
const student = (userId: string, slots: WatchSlot[], checked: string | null = null, marks: WatchStudent["marks"] = []): WatchStudent => ({
  userId, slots, marks, attendanceCheckedAt: checked ? at(checked) : null,
});
const mark = (courseCode: string, time: string) => ({ courseCode, createdAt: at(time), presentDelta: 1, absentDelta: 0 });

describe("the mark watch", () => {
  it("waits on a class from 10 minutes after it starts until 4 hours after it ends, while unmarked", () => {
    const sara = student("sara", [la]);
    expect(watchGroups([sara], at("11:35"))).toEqual([]);
    expect(watchGroups([sara], at("11:40"))).toEqual([{ key: "oc-la|1|690|E-1", courseCode: "GSC 121", courseTitle: "GSC 121", members: ["sara"] }]);
    expect(watchGroups([sara], at("16:30"))).toHaveLength(1);
    expect(watchGroups([sara], at("16:31"))).toEqual([]);
    expect(watchGroups([student("sara", [la], null, [mark("GSC 121", "12:40")])], at("12:45"))).toEqual([]);
    // A mark from before the class began (yesterday's class, marked late) doesn't count for today's.
    expect(watchGroups([student("sara", [la], null, [mark("GSC 121", "09:00")])], at("12:45"))).toHaveLength(1);
  });

  it("never watches a class it couldn't match to the attendance page, or another day's", () => {
    expect(watchGroups([student("sara", [slot("11:30", 60, null, "oc-x")])], at("12:00"))).toEqual([]);
    expect(watchGroups([student("sara", [{ ...la, weekDay: 2 }])], at("12:00"))).toEqual([]);
  });

  it("groups the same class across students, but not other rooms or times", () => {
    const groups = watchGroups(
      [student("ali", [la, slot("08:30", 180, "CSL 221", "oc-lab")]), student("sara", [la, slot("08:30", 180, "CSL 221", "oc-lab", "Lab-2")]), student("omar", [slot("14:00", 60, "GSC 121", "oc-la")])],
      at("12:00"),
    );
    expect(groups.map((g) => [g.key, g.members])).toEqual([
      ["oc-lab|1|510|E-1", ["ali"]],
      ["oc-la|1|690|E-1", ["ali", "sara"]],
      ["oc-lab|1|510|Lab-2", ["sara"]],
    ]);
  });

  it("sends the fewest scouts, longest-unchecked first, and skips classes someone just looked at", () => {
    const students = [
      student("ali", [la, slot("08:30", 180, "CSL 221", "oc-lab")], "11:50"),
      student("sara", [la], "11:40"),
      student("zara", [la], null),
    ];
    const groups = watchGroups(students, at("12:00"));
    // Zara (never looked at) covers LA; the lab only has Ali.
    expect(pickScouts(groups, students, at("12:00"), new Set())).toEqual(["zara", "ali"]);
    // Next run: Zara is fresh, so LA needs nobody; Ali was looked at 2 minutes ago, so the lab waits too.
    const later = [{ ...students[0]!, attendanceCheckedAt: at("12:03") }, students[1]!, { ...students[2]!, attendanceCheckedAt: at("12:05") }];
    expect(pickScouts(watchGroups(later, at("12:06")), later, at("12:06"), new Set())).toEqual([]);
    // Ali was read earlier in this same run: both his classes are covered.
    expect(pickScouts(groups, students, at("12:00"), new Set(["ali"]))).toEqual([]);
  });

  it("when a scout's class is marked, reads everyone else in that class", () => {
    const students = [student("ali", [la, slot("08:30", 180, "CSL 221", "oc-lab")]), student("sara", [la]), student("zara", [la])];
    const groups = watchGroups(students, at("12:00"));
    expect(classmatesToRead(groups, "zara", new Set(["GSC 121"])).sort()).toEqual(["ali", "sara"]);
    expect(classmatesToRead(groups, "ali", new Set(["CSL 221"]))).toEqual([]);
    expect(classmatesToRead(groups, "ali", new Set(["MTH 999"]))).toEqual([]);
  });
});
