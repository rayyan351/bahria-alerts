import { currentCgpa, papersFromTables, type ExamPaper } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { eq } from "drizzle-orm";
import type { WebDeps } from "./deps.js";

const { communityServices, examSeating, portalAccounts, resultSemesters, resultSnapshots } = schema;

export interface ResultCourse {
  code: string;
  title: string;
  creditHours: number | null;
  /** Null until the grade is posted. */
  grade: string | null;
  gradePoints: number | null;
}

export interface ResultSemester {
  label: string;
  gpa: number | null;
  /** The CGPA after this semester. */
  cgpa: number | null;
  courses: ResultCourse[];
}

export interface SeatingPlanTable {
  caption: string | null;
  headers: string[];
  rows: string[][];
}

export interface CommunityActivityView {
  semester: string;
  organization: string;
  jobTitle: string | null;
  /** "2026-12-03", or null. */
  completedOn: string | null;
  hours: number;
}

export interface Exams {
  /** The student's CGPA now (after the newest semester that has one), or null before any is posted. */
  cgpa: { value: number; after: string } | null;
  /** Newest semester first. */
  semesters: ResultSemester[];
  /** Null until the checker has looked at the seating plan page once. */
  seating: {
    state: "none" | "published";
    /** "Final-Term, Fall-2026" */
    exam: string | null;
    /** The plan by paper, in date order. Null when the page wasn't in the layout we know: `tables` then has it as it is. */
    papers: ExamPaper[] | null;
    tables: SeatingPlanTable[];
    publishedAt: string | null;
    checkedAt: string;
  } | null;
  /** Credited community service, newest first. Null until the checker has read the page once. */
  community: { totalHours: number; activities: CommunityActivityView[]; checkedAt: string } | null;
}

/** One student's results and seating plan, as the checker last read them from their CMS. Personal: never shared. */
export async function getExams(deps: WebDeps, userId: string): Promise<Exams> {
  const [semesterRows, courseRows, [seatingRow], communityRows, [account]] = await Promise.all([
    deps.db.select().from(resultSemesters).where(eq(resultSemesters.userId, userId)),
    deps.db.select().from(resultSnapshots).where(eq(resultSnapshots.userId, userId)),
    deps.db.select().from(examSeating).where(eq(examSeating.userId, userId)),
    deps.db.select().from(communityServices).where(eq(communityServices.userId, userId)),
    deps.db.select({ communityCheckedAt: portalAccounts.communityCheckedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId)),
  ]);

  const coursesBySemester = new Map<string, ResultCourse[]>();
  // keyResults numbers repeats of a course code (#1, #2) in page order, so that is the order to show them in.
  for (const r of [...courseRows].sort((a, b) => a.resultKey.localeCompare(b.resultKey, "en", { numeric: true }))) {
    if (!r.semester) continue; // saved before semesters were recorded; the next results read fills it in
    const list = coursesBySemester.get(r.semester) ?? [];
    list.push({ code: r.courseCode, title: r.courseTitle, creditHours: r.creditHours, grade: r.grade, gradePoints: r.gradePoints });
    coursesBySemester.set(r.semester, list);
  }

  const cgpa = currentCgpa(semesterRows);
  const planTables = seatingRow?.state === "published" ? seatingRow.tables : [];
  const papers = papersFromTables(planTables);
  return {
    cgpa: cgpa ? { value: cgpa.cgpa, after: cgpa.after } : null,
    semesters: [...semesterRows]
      .sort((a, b) => b.position - a.position)
      .map((s) => ({ label: s.label, gpa: s.gpa, cgpa: s.cgpa, courses: coursesBySemester.get(s.label) ?? [] })),
    seating: seatingRow
      ? {
          state: seatingRow.state === "published" ? "published" : "none",
          exam: papers ? (planTables[0]?.caption ?? null) : null,
          papers,
          tables: papers ? [] : planTables,
          publishedAt: seatingRow.publishedAt?.toISOString() ?? null,
          checkedAt: seatingRow.checkedAt.toISOString(),
        }
      : null,
    community: account?.communityCheckedAt
      ? {
          totalHours: communityRows.reduce((n, a) => n + a.hours, 0),
          activities: [...communityRows]
            .sort((a, b) => (b.completedOn ?? "").localeCompare(a.completedOn ?? "") || a.organization.localeCompare(b.organization))
            .map((a) => ({ semester: a.semester, organization: a.organization, jobTitle: a.jobTitle, completedOn: a.completedOn, hours: a.hours })),
          checkedAt: account.communityCheckedAt.toISOString(),
        }
      : null,
  };
}
