import { schema } from "@bahria-alerts/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

/*
 * The Courses screen: each of the student's courses, and what its LMS holds (assignments, lecture
 * notes, quizzes) as the checker last read it. Class-shared rows, plus the student's own
 * "submitted" state from item_status. Only courses the student is enrolled in.
 */

const { courses, enrollments, items, itemStatus } = schema;
const DAY = 24 * 3_600_000;
/** Things the checker first saw this recently are marked "new". */
export const NEW_FOR_MS = 3 * DAY;

export interface CourseSummary {
  id: string;
  title: string;
  muted: boolean;
  /** Assignments whose deadline hasn't passed. */
  openAssignments: number;
  /** The soonest of those, for "Next due". */
  nextDeadline: string | null;
  /** Items first seen in the last few days, of any kind. */
  newItems: number;
}

export interface CourseAssignment {
  id: string;
  number: string;
  title: string;
  deadline: string | null;
  extended: boolean;
  hasSolution: boolean;
  /** The student's own state, as their LMS last showed it; null when not known yet. */
  submitted: boolean | null;
  isNew: boolean;
}

export interface CourseLecture {
  id: string;
  week: string;
  title: string;
  /** Files in that week; null for rows saved before files were counted. */
  files: number | null;
  videos: number;
  isNew: boolean;
}

export interface CourseQuiz {
  id: string;
  number: string;
  title: string;
  hasFile: boolean;
  hasSolution: boolean;
  isNew: boolean;
}

export interface CourseDetail {
  id: string;
  title: string;
  muted: boolean;
  assignments: CourseAssignment[];
  lectures: CourseLecture[];
  quizzes: CourseQuiz[];
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
/** Week "10" after week "9": numbers in order, anything else after them. */
const byNumber = (a: string, b: string) => (Number(a) || Infinity) - (Number(b) || Infinity) || a.localeCompare(b);

export async function getCourses(deps: WebDeps, userId: string): Promise<CourseSummary[]> {
  const mine = await deps.db
    .select({ id: courses.id, title: courses.title, muted: enrollments.muted })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(eq(enrollments.userId, userId))
    .orderBy(asc(courses.title));
  if (mine.length === 0) return [];

  const rows = await deps.db
    .select({ courseId: items.courseId, type: items.type, deadlineAt: items.deadlineAt, firstSeenAt: items.firstSeenAt })
    .from(items)
    .where(and(inArray(items.courseId, mine.map((c) => c.id)), isNull(items.removedAt), inArray(items.type, ["assignment", "lecture", "quiz"])));

  const now = deps.now().getTime();
  return mine.map((c) => {
    const own = rows.filter((r) => r.courseId === c.id);
    const open = own.filter((r) => r.type === "assignment" && r.deadlineAt && r.deadlineAt.getTime() > now).sort((a, b) => a.deadlineAt!.getTime() - b.deadlineAt!.getTime());
    return {
      ...c,
      openAssignments: open.length,
      nextDeadline: open[0]?.deadlineAt?.toISOString() ?? null,
      newItems: own.filter((r) => now - r.firstSeenAt.getTime() < NEW_FOR_MS).length,
    };
  });
}

export async function getCourse(deps: WebDeps, userId: string, courseId: string): Promise<CourseDetail> {
  const [course] = await deps.db
    .select({ id: courses.id, title: courses.title, muted: enrollments.muted })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId)));
  // Someone else's course, or one that doesn't exist: the same answer, so nothing leaks.
  if (!course) throw new HttpError(404, "NO_COURSE", "That course isn't one of yours.");

  const [rows, mine] = await Promise.all([
    deps.db.select().from(items).where(and(eq(items.courseId, courseId), isNull(items.removedAt))),
    deps.db
      .select({ itemId: itemStatus.itemId, submitted: itemStatus.submitted })
      .from(itemStatus)
      .innerJoin(items, eq(items.id, itemStatus.itemId))
      .where(and(eq(itemStatus.userId, userId), eq(items.courseId, courseId))),
  ]);
  const submitted = new Map(mine.map((m) => [m.itemId, m.submitted]));
  const now = deps.now().getTime();
  const isNew = (r: typeof items.$inferSelect) => now - r.firstSeenAt.getTime() < NEW_FOR_MS;

  const assignments = rows
    .filter((r) => r.type === "assignment")
    .map((r): CourseAssignment => ({
      id: r.id,
      number: str(r.data.number),
      title: r.title,
      deadline: r.deadlineAt?.toISOString() ?? null,
      extended: r.data.extension !== null && r.data.extension !== undefined,
      hasSolution: bool(r.data.hasSolution, Boolean(r.data.solutionFileName)),
      submitted: submitted.get(r.id) ?? null,
      isNew: isNew(r),
    }))
    // Open ones first (soonest due on top), then past ones (most recent first).
    .sort((a, b) => {
      const ta = a.deadline ? Date.parse(a.deadline) : -Infinity;
      const tb = b.deadline ? Date.parse(b.deadline) : -Infinity;
      const oa = ta > now;
      const ob = tb > now;
      if (oa !== ob) return oa ? -1 : 1;
      return oa ? ta - tb : tb - ta;
    });

  const lectures = rows
    .filter((r) => r.type === "lecture")
    .map((r): CourseLecture => {
      const names = Array.isArray(r.data.fileNames) ? r.data.fileNames.length : 0;
      const count = typeof r.data.fileCount === "number" ? r.data.fileCount : null;
      return {
        id: r.id,
        week: str(r.data.week),
        title: r.title,
        files: count ?? (names > 0 ? names : null),
        videos: Array.isArray(r.data.videoLinks) ? r.data.videoLinks.length : 0,
        isNew: isNew(r),
      };
    })
    .sort((a, b) => byNumber(b.week, a.week)); // newest week first

  const quizzes = rows
    .filter((r) => r.type === "quiz")
    .map((r): CourseQuiz => ({
      id: r.id,
      number: str(r.data.number),
      title: r.title,
      hasFile: bool(r.data.hasQuizFile, Boolean(r.data.quizFileName)),
      hasSolution: bool(r.data.hasSolution, Boolean(r.data.solutionFileName)),
      isNew: isNew(r),
    }))
    .sort((a, b) => byNumber(b.number, a.number));

  return { ...course, assignments, lectures, quizzes };
}
