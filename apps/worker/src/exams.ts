import { activityKey, diffCommunity, diffGpa, diffResults, diffSeating, isScheduled, keyResults, papersFromTables, type SeatingSnapshot, type SemesterSummary } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { and, eq, lt, max, ne } from "drizzle-orm";
import type { CycleDeps, Portal } from "./cycle.js";
import { pgSafe, recordEvent } from "./store.js";

/*
 * A student's own exam pages on the CMS: results (grades, GPA, CGPA), the exam seating plan and
 * community service hours. All personal: stored per student, alerted only to them, deleted with
 * their account.
 */

const { communityServices, examSeating, portalAccounts, resultSemesters, resultSnapshots } = schema;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A student's published plan is re-read at most this often, on whatever visit they get: rooms and seats still move. */
export const SEATING_EVERY_MS = HOUR;
/** While a student has no plan, the page is looked at on every visit (checks are 30 minutes apart). */
export const SEATING_LOOK_MS = 25 * MINUTE;
/** Community service hours are credited a few times a semester: the page is read at most this often per student. */
export const COMMUNITY_EVERY_MS = 3 * HOUR;

/**
 * Reads the results page: per-course grades (a "result posted" alert each) and each semester's GPA
 * and CGPA (a "GPA posted" alert when one appears or changes). A semester whose GPA row couldn't be
 * read keeps the GPA it had, so a missing row never turns into a false "posted again" later.
 */
export async function syncResults(deps: CycleDeps, portal: Portal, userId: string): Promise<number> {
  const semesters = await portal.getResultSemesters();
  // keyResults keeps the page's order, so row i is course i of this flat list.
  const flat = semesters.flatMap((s) => s.courses.map((course) => ({ course, semester: s.label })));
  const rows = keyResults(flat.map((f) => f.course));
  const unreadable = semesters.filter((s) => !s.summaryFound).map((s) => s.label);
  if (unreadable.length > 0) deps.log.warn("No GPA row on the results page for some semesters; keeping their last known GPA", { semesters: unreadable });
  const now = deps.now();

  return deps.db.transaction(async (tx) => {
    const prev = await tx.select().from(resultSnapshots).where(eq(resultSnapshots.userId, userId));
    const prevSemesters = await tx.select().from(resultSemesters).where(eq(resultSemesters.userId, userId));
    const known = new Map(prevSemesters.map((s) => [s.label, s]));

    const next: SemesterSummary[] = semesters.map((s) => {
      const old = known.get(s.label);
      return s.summaryFound
        ? { label: s.label, position: s.position, gpa: s.gpa, cgpa: s.cgpa }
        : { label: s.label, position: s.position, gpa: old?.gpa ?? null, cgpa: old?.cgpa ?? null };
    });
    const found = [
      ...diffResults(prev, rows, { baseline: prev.length === 0 }),
      ...diffGpa(prevSemesters, next, { baseline: prevSemesters.length === 0 }),
    ];

    for (const [i, r] of rows.entries()) {
      const { course, semester } = flat[i]!;
      const values = pgSafe({
        courseCode: r.courseCode, courseTitle: r.courseTitle, grade: r.grade, updatedAt: now,
        semester, creditHours: course.creditHours || null, gradePoints: course.gradePoints,
      });
      await tx.insert(resultSnapshots).values({ userId, resultKey: r.resultKey, ...values }).onConflictDoUpdate({ target: [resultSnapshots.userId, resultSnapshots.resultKey], set: values });
    }
    for (const s of next) {
      const values = { position: s.position, gpa: s.gpa, cgpa: s.cgpa, updatedAt: now };
      await tx.insert(resultSemesters).values({ userId, label: pgSafe(s.label), ...values }).onConflictDoUpdate({ target: [resultSemesters.userId, resultSemesters.label], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload, createdAt: now });
    return found.length;
  });
}

/** Whether this student's seating plan page is due a read, now that they are signed in anyway. */
export async function seatingDue(deps: CycleDeps, userId: string): Promise<boolean> {
  const [row] = await deps.db.select({ state: examSeating.state, checkedAt: examSeating.checkedAt }).from(examSeating).where(eq(examSeating.userId, userId));
  return !row || deps.now().getTime() - row.checkedAt.getTime() >= (row.state === "published" ? SEATING_EVERY_MS : SEATING_LOOK_MS);
}

/**
 * Students without a plan whose page was last read before someone else's plan came out (or changed),
 * longest-unread first. Plans come out for everyone at about the same time, so one student's news
 * is the reason to look at the others now. Each is read once per piece of news.
 */
export async function studentsToTell(deps: CycleDeps): Promise<string[]> {
  const [news] = await deps.db.select({ at: max(examSeating.publishedAt) }).from(examSeating).where(eq(examSeating.state, "published"));
  if (!news?.at) return [];
  const rows = await deps.db
    .select({ userId: examSeating.userId, checkedAt: examSeating.checkedAt })
    .from(examSeating)
    .where(and(ne(examSeating.state, "published"), lt(examSeating.checkedAt, news.at)))
    .orderBy(examSeating.checkedAt);
  return rows.filter((r) => deps.now().getTime() - r.checkedAt.getTime() >= SEATING_LOOK_MS).map((r) => r.userId);
}

/**
 * Reads the exam seating plan page and stores what it shows. A new plan, or a change to a paper still
 * to come, is alerted. Returns the events created, and whether the plan isn't in the layout we know
 * (it is then shown to the student as the CMS's own tables).
 */
export async function syncSeating(deps: CycleDeps, portal: Portal, userId: string): Promise<{ events: number; unreadable: boolean }> {
  const plan = await portal.getExamSeating();
  const now = deps.now();
  const tables = plan.state === "published" ? plan.tables : [];
  const papers = papersFromTables(tables);
  // Courses listed with no date and no room anywhere: nothing has been planned yet.
  const published = plan.state === "published" && (papers === null || papers.some(isScheduled));
  const next: SeatingSnapshot = published ? { state: "published", fingerprint: plan.fingerprint, papers } : { state: "none", fingerprint: null, papers: null };

  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(examSeating).where(eq(examSeating.userId, userId));
    const prev: SeatingSnapshot | null = row ? { state: row.state === "published" ? "published" : "none", fingerprint: row.fingerprint, papers: papersFromTables(row.tables) } : null;
    const found = diffSeating(prev, next, now);
    const samePlan = prev?.state === "published" && found.length === 0;
    const values = {
      state: next.state, fingerprint: next.fingerprint, tables: published ? pgSafe(tables) : [], checkedAt: now,
      publishedAt: published ? (samePlan ? row!.publishedAt : now) : null,
    };
    await tx.insert(examSeating).values({ userId, ...values }).onConflictDoUpdate({ target: examSeating.userId, set: values });
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: pgSafe(e.payload), createdAt: now });
    return { events: found.length, unreadable: published && papers === null };
  });
}

/** Whether this student's community services page is due a read. */
export async function communityDue(deps: CycleDeps, userId: string): Promise<boolean> {
  const [row] = await deps.db.select({ at: portalAccounts.communityCheckedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId));
  return !row?.at || deps.now().getTime() - row.at.getTime() >= COMMUNITY_EVERY_MS;
}

/**
 * Reads the community services page: an alert for each newly credited activity (or changed hours),
 * with the new total. The first read is a silent baseline. A page that suddenly shows nothing while
 * activities are stored is not trusted: the stored ones stay, so they can never be announced twice.
 */
export async function syncCommunity(deps: CycleDeps, portal: Portal, userId: string): Promise<number> {
  const page = await portal.getCommunityServices();
  const now = deps.now();

  return deps.db.transaction(async (tx) => {
    const [account] = await tx.select({ at: portalAccounts.communityCheckedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId));
    const prev = await tx.select().from(communityServices).where(eq(communityServices.userId, userId));
    await tx.update(portalAccounts).set({ communityCheckedAt: now }).where(eq(portalAccounts.userId, userId));
    if (page.activities.length === 0 && prev.length > 0) {
      deps.log.warn("The community services page showed nothing; keeping the stored activities");
      return 0;
    }

    const found = diffCommunity(account?.at ? prev : null, page.activities, page.totalHours);
    const firstSeen = new Map(prev.map((p) => [p.activityKey, p.firstSeenAt]));
    await tx.delete(communityServices).where(eq(communityServices.userId, userId));
    const rows = new Map(page.activities.map((a) => [activityKey(a), a]));
    if (rows.size > 0) {
      await tx.insert(communityServices).values(
        [...rows].map(([key, a]) => pgSafe({ userId, activityKey: key, ...a, firstSeenAt: firstSeen.get(key) ?? now })),
      );
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload, createdAt: now });
    return found.length;
  });
}
