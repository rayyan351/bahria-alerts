import type { PersonalEvent } from "./personal.js";

/*
 * Rules for a student's results summary (GPA, CGPA). Pure: no I/O, no clock.
 * Both are personal: their events go only to the student they belong to.
 */

/** One semester on the CMS results page, as stored. */
export interface SemesterSummary {
  /** "Fall-2026": the semester, and its identity. */
  label: string;
  /** Order on the results page, oldest first. */
  position: number;
  gpa: number | null;
  cgpa: number | null;
}

/** GPAs as the CMS prints them: two decimals. */
export const formatGpa = (v: number) => v.toFixed(2);

/** Equal as printed (two decimals), so float storage noise never reads as a changed GPA. */
const sameGpa = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);

/** The CGPA after the newest semester that has one: the student's standing now. */
export function currentCgpa(semesters: SemesterSummary[]): { cgpa: number; after: string } | null {
  const latest = [...semesters].sort((a, b) => b.position - a.position).find((s) => s.cgpa !== null);
  return latest ? { cgpa: latest.cgpa!, after: latest.label } : null;
}

/**
 * A GPA alert when a semester's GPA is posted, or a posted one changes (a re-graded course moves it).
 * A GPA going back to "N/A" says nothing new and sends nothing; the first read of a student is a silent baseline.
 */
export function diffGpa(prev: SemesterSummary[], next: SemesterSummary[], opts: { baseline: boolean }): PersonalEvent[] {
  if (opts.baseline) return [];
  const before = new Map(prev.map((s) => [s.label, s]));
  const events: PersonalEvent[] = [];
  for (const s of next) {
    if (s.gpa === null) continue;
    const old = before.get(s.label);
    if (old && sameGpa(old.gpa, s.gpa) && sameGpa(old.cgpa, s.cgpa)) continue;
    events.push({
      kind: "gpa_posted",
      payload: { semester: s.label, gpa: s.gpa, cgpa: s.cgpa, previousGpa: old?.gpa ?? null },
    });
  }
  return events;
}
