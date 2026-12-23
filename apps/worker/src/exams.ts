import { activityKey, diffCommunity, diffGpa, diffResults, diffSeating, keyResults, type SemesterSummary } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { eq } from "drizzle-orm";
import type { CycleDeps, Portal } from "./cycle.js";
import { pgSafe, recordEvent } from "./store.js";

/*
 * A student's own exam pages on the CMS: results (grades, GPA, CGPA), the exam seating plan and
 * community service hours. All personal: stored per student, alerted only to them, deleted with
 * their account.
 */

const { communityServices, examSeating, portalAccounts, resultSemesters, resultSnapshots } = schema;
const HOUR = 3_600_000;

/** The seating plan page is read at most this often per student: one extra CMS page, and plans come out days before exams. */
export const SEATING_EVERY_MS = 3 * HOUR;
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

/** Whether this student's seating plan page is due a read. */
export async function seatingDue(deps: CycleDeps, userId: string): Promise<boolean> {
  const [row] = await deps.db.select({ checkedAt: examSeating.checkedAt }).from(examSeating).where(eq(examSeating.userId, userId));
  return !row || deps.now().getTime() - row.checkedAt.getTime() >= SEATING_EVERY_MS;
}

/**
 * Reads the exam seating plan page and stores what it shows. A new or changed plan is alerted; the
 * plan's tables are kept (plain text, size-capped by the parser) so the app can show and save them.
 * Returns the events created, and whether the plan was published but had no table we could read.
 */
export async function syncSeating(deps: CycleDeps, portal: Portal, userId: string): Promise<{ events: number; unreadable: boolean }> {
  const plan = await portal.getExamSeating();
  const now = deps.now();
  const tables = plan.state === "published" ? plan.tables : [];
  const fingerprint = plan.state === "published" ? plan.fingerprint : null;
  const exams = tables.reduce((n, t) => n + t.rows.length, 0);

  return deps.db.transaction(async (tx) => {
    const [prev] = await tx.select().from(examSeating).where(eq(examSeating.userId, userId));
    const found = diffSeating(prev ? { state: prev.state as "none" | "published", fingerprint: prev.fingerprint } : null, { state: plan.state, fingerprint, exams });
    const samePlan = prev?.state === "published" && prev.fingerprint === fingerprint;
    const values = {
      state: plan.state, fingerprint, tables: pgSafe(tables), checkedAt: now,
      publishedAt: plan.state === "published" ? (samePlan ? prev!.publishedAt : now) : null,
    };
    await tx.insert(examSeating).values({ userId, ...values }).onConflictDoUpdate({ target: examSeating.userId, set: values });
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload, createdAt: now });
    return { events: found.length, unreadable: plan.state === "published" && tables.length === 0 };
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
