import { describe, expect, it } from "vitest";
import { currentCgpa, describeEvent, diffGpa, diffSeating, type SemesterSummary } from "../src/index.js";

const opts = { now: new Date("2026-12-04T10:00:00Z"), attendanceWarnBelow: 75 };
const sem = (label: string, position: number, gpa: number | null, cgpa: number | null): SemesterSummary => ({ label, position, gpa, cgpa });

describe("GPA", () => {
  const before = [sem("Fall-2025", 0, 3.26, 3.26), sem("Spring-2026", 1, 2.79, 3.01), sem("Fall-2026", 2, null, null)];

  it("the CGPA now is the newest one posted", () => {
    expect(currentCgpa(before)).toEqual({ cgpa: 3.01, after: "Spring-2026" });
    expect(currentCgpa([sem("Fall-2026", 0, null, null)])).toBeNull();
    expect(currentCgpa([])).toBeNull();
  });

  it("alerts when a semester's GPA is posted", () => {
    const [e, ...rest] = diffGpa(before, [...before.slice(0, 2), sem("Fall-2026", 2, 3.4, 3.14)], { baseline: false });
    expect(rest).toEqual([]);
    expect(e).toEqual({ kind: "gpa_posted", payload: { semester: "Fall-2026", gpa: 3.4, cgpa: 3.14, previousGpa: null } });
    expect(describeEvent(e!, opts)).toMatchObject({ label: "GPA posted", course: "Fall-2026", headline: "GPA 3.40", detail: "CGPA 3.14 overall.", tone: "good" });
  });

  it("alerts again when a posted GPA changes, saying what it was", () => {
    const [e] = diffGpa(before, [sem("Fall-2025", 0, 3.33, 3.33), ...before.slice(1)], { baseline: false });
    expect(describeEvent(e!, opts)).toMatchObject({ label: "GPA updated", headline: "GPA 3.33 (was 3.26)" });
  });

  it("is silent when nothing changed, on the first read, and when a GPA goes back to N/A", () => {
    expect(diffGpa(before, before, { baseline: false })).toEqual([]);
    // 3.37 read back from a single-precision column is 3.3699998855590820: still the same GPA.
    expect(diffGpa([sem("Fall-2025", 0, Math.fround(3.37), Math.fround(3.37))], [sem("Fall-2025", 0, 3.37, 3.37)], { baseline: false })).toEqual([]);
    expect(diffGpa([], before, { baseline: true })).toEqual([]);
    expect(diffGpa(before, [sem("Fall-2025", 0, null, null)], { baseline: false })).toEqual([]);
  });
});

describe("exam seating plan", () => {
  const none = { state: "none" as const, fingerprint: null };
  const plan = (fingerprint: string, exams = 5) => ({ state: "published" as const, fingerprint, exams });

  it("alerts when a plan is published", () => {
    const [e] = diffSeating(none, plan("a"));
    expect(e).toEqual({ kind: "seating_plan", payload: { updated: false, exams: 5 } });
    expect(describeEvent(e!, opts)).toMatchObject({ label: "Exam seating plan is out", headline: "Your rooms and seats for 5 papers", glyph: "seat" });
  });

  it("alerts again when the plan changes, and only then", () => {
    expect(diffSeating({ state: "published", fingerprint: "a" }, plan("a"))).toEqual([]);
    const [e] = diffSeating({ state: "published", fingerprint: "a" }, plan("b", 1));
    expect(describeEvent(e!, opts)).toMatchObject({ label: "Exam seating plan changed", headline: "Your rooms and seats for 1 paper" });
  });

  it("is silent on the first read and when a plan is taken down", () => {
    expect(diffSeating(null, plan("a"))).toEqual([]);
    expect(diffSeating({ state: "published", fingerprint: "a" }, { ...none, exams: 0 })).toEqual([]);
  });

  it("a plan whose tables couldn't be read still gets a useful line", () => {
    const [e] = diffSeating(none, plan("a", 0));
    expect(describeEvent(e!, opts).headline).toBe("Your exam rooms and seats");
  });
});
