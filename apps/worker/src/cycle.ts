import {
  diffAttendance, diffItems, diffResults, keyResults, observeAnnouncement, observeAssignment, observeLectureNote, observeQuiz,
  planReminders, type ItemType, type ObservedItem,
} from "@bahria-alerts/core";
import { schema, type Db } from "@bahria-alerts/db";
import { isPortalError, type BahriaPortalClient, type CmsCredentials, type PortalErrorCode } from "@bahria-alerts/portal-client";
import { eq } from "drizzle-orm";
import type { Logger } from "./logger.js";
import { flushDeliveries } from "./notifier/deliver.js";
import type { Mailer } from "./notifier/mailer.js";
import { applyDiff, getLastCheck, getState, loadReminderCandidates, loadStoredItems, recordEvent, setState, upsertCourse, type Course, type User } from "./store.js";

const { attendanceSnapshots, checkRuns, resultSnapshots } = schema;
const HOUR = 60 * 60 * 1000;

/** The parts of BahriaPortalClient the cycle uses. Tests pass a scripted fake. */
export type Portal = Pick<
  BahriaPortalClient,
  "signIn" | "openLms" | "getLmsContext" | "getAssignments" | "getLectureNotes" | "getQuizzes" | "getAnnouncements" | "getAttendance" | "getResults"
>;

export interface CycleDeps {
  db: Db;
  createPortal: () => Portal;
  credentials: CmsCredentials;
  owner: User;
  mailer: Mailer;
  log: Logger;
  now: () => Date;
  attendanceWarnBelow: number;
}

export interface CycleResult {
  status: "ok" | "partial" | "failed" | "skipped";
  errorCode: PortalErrorCode | "UNEXPECTED" | null;
  stats: { coursesChecked: number; pagesRead: number; events: number; emailsSent: number; emailsFailed: number; problems: string[] };
}

/** How often each kind of page is read. Assignments are the product; the rest change rarely. */
const REFRESH_EVERY_MS: Record<ItemType, number> = { assignment: 0, lecture: 6 * HOUR, quiz: 24 * HOUR, announcement: 24 * HOUR };

/** Two wrong-password answers in a row and we stop trying, so the account never gets locked. */
export const MAX_LOGIN_FAILURES = 2;
const ADMIN_ALERT_EVERY_MS = 6 * HOUR;

export const STATE = { surveyLock: "survey_lock", loginFailures: "login_failures", paused: "paused_login" } as const;

export async function runCycle(deps: CycleDeps): Promise<CycleResult> {
  const { db, log } = deps;
  const startedAt = deps.now();
  const result: CycleResult = { status: "ok", errorCode: null, stats: { coursesChecked: 0, pagesRead: 0, events: 0, emailsSent: 0, emailsFailed: 0, problems: [] } };
  const [run] = await db.insert(checkRuns).values({ startedAt }).returning({ id: checkRuns.id });

  const problem = (code: string, where: string) => {
    result.stats.problems.push(`${code}@${where}`);
    if (result.status === "ok") result.status = "partial";
  };

  try {
    if (await getState<boolean>(db, STATE.paused)) {
      result.status = "skipped";
      result.errorCode = "LOGIN_FAILED";
      log.warn("Checks are paused after repeated sign-in failures. Fix the password, then run: pnpm resume");
    } else {
      await checkPortals(deps, result, problem);
    }
  } catch (err) {
    result.status = "failed";
    result.errorCode = isPortalError(err) ? err.code : "UNEXPECTED";
    if (isPortalError(err)) log.warn(`Cycle stopped: ${err.code}`, err.details);
    else log.error("Cycle stopped by an unexpected error", { message: (err as Error).message });
    if (!isPortalError(err)) await adminAlert(deps, "unexpected", "Bahria Alerts hit an unexpected error", `The checker stopped with: ${(err as Error).message}\n\nNo alerts were sent from this run.`);
  }

  // These two only use the database, so they still run when the portal is down:
  // a reminder for a deadline we already know about must not depend on today's fetch.
  try {
    result.stats.events += await createReminders(deps);
    const mail = await flushDeliveries(db, deps.mailer, { now: deps.now(), attendanceWarnBelow: deps.attendanceWarnBelow }, log);
    result.stats.emailsSent = mail.sent;
    result.stats.emailsFailed = mail.failed;
  } catch (err) {
    log.error("Reminders or email delivery failed", { message: (err as Error).message });
    if (result.status === "ok") result.status = "partial";
  }

  await db.update(checkRuns).set({ finishedAt: deps.now(), status: result.status, errorCode: result.errorCode, stats: result.stats }).where(eq(checkRuns.id, run!.id));
  log.info(`Cycle ${result.status}`, { ...result.stats, errorCode: result.errorCode });
  return result;
}

async function checkPortals(deps: CycleDeps, result: CycleResult, problem: (code: string, where: string) => void): Promise<void> {
  const { db, log } = deps;
  const portal = deps.createPortal();

  // ----- sign in -----
  try {
    await portal.signIn(deps.credentials);
  } catch (err) {
    if (isPortalError(err, "LOGIN_FAILED")) {
      const failures = ((await getState<number>(db, STATE.loginFailures)) ?? 0) + 1;
      await setState(db, STATE.loginFailures, failures, deps.now());
      if (failures >= MAX_LOGIN_FAILURES) {
        await setState(db, STATE.paused, true, deps.now());
        await adminAlert(deps, "login", "Bahria Alerts can't sign in to the CMS", `The CMS rejected the saved password ${failures} times in a row, so checks are paused to avoid locking the account.\n\nUpdate BAHRIA_PASSWORD, then run "pnpm resume" in apps/worker.`, true);
      }
    } else if (isPortalError(err, "SURVEY_LOCK")) {
      await noteSurveyLock(deps, result);
      problem("SURVEY_LOCK", "sign-in");
      return;
    }
    throw err;
  }
  await setState(db, STATE.loginFailures, 0, deps.now());

  // ----- personal pages (owner only) -----
  for (const [name, sync] of [["attendance", syncAttendance], ["results", syncResults]] as const) {
    try {
      result.stats.events += await sync(deps, portal);
      result.stats.pagesRead += 1;
    } catch (err) {
      if (!(await tolerate(deps, err, name, problem, result))) throw err;
    }
  }

  // ----- LMS -----
  try {
    await portal.openLms();
  } catch (err) {
    if (isPortalError(err, "SURVEY_LOCK")) {
      await noteSurveyLock(deps, result);
      problem("SURVEY_LOCK", "open-lms");
      return;
    }
    if (isPortalError(err, "LMS_HANDOFF_FAILED")) {
      problem("LMS_HANDOFF_FAILED", "open-lms");
      log.warn("Could not open the LMS this cycle", err.details);
      return;
    }
    throw err;
  }
  if (await getState<boolean>(db, STATE.surveyLock)) await setState(db, STATE.surveyLock, false, deps.now());

  const ctx = await portal.getLmsContext();
  const semester = ctx.semesters.find((s) => s.selected) ?? ctx.semesters[0]!;
  let reauthUsed = false;

  for (const c of ctx.courses) {
    const course = await upsertCourse(db, { semesterCode: semester.code, semesterEncodedId: semester.encodedId, offeredCourseId: c.offeredCourseId, encodedId: c.encodedId, title: c.title });
    result.stats.coursesChecked += 1;

    for (const type of ["assignment", "lecture", "quiz", "announcement"] as const) {
      const last = await getLastCheck(db, course.id, type);
      if (last && deps.now().getTime() - last.getTime() < REFRESH_EVERY_MS[type]) continue;

      try {
        let observed: ObservedItem[];
        try {
          observed = await fetchItems(portal, type, course);
        } catch (err) {
          // The session can expire mid-cycle. Sign in again once and retry this page.
          if (!isPortalError(err, "SESSION_EXPIRED") || reauthUsed) throw err;
          reauthUsed = true;
          await portal.signIn(deps.credentials);
          await portal.openLms();
          observed = await fetchItems(portal, type, course);
        }
        result.stats.pagesRead += 1;
        result.stats.events += await saveItems(deps, course, type, observed, last === null);
      } catch (err) {
        if (!(await tolerate(deps, err, `${type}:${course.title}`, problem, result))) throw err;
      }
    }
  }
}

function fetchItems(portal: Portal, type: ItemType, course: Course): Promise<ObservedItem[]> {
  const args = [course.semesterEncodedId, course.encodedId] as const;
  switch (type) {
    case "assignment": return portal.getAssignments(...args).then((rows) => rows.map(observeAssignment));
    case "lecture": return portal.getLectureNotes(...args).then((rows) => rows.map(observeLectureNote));
    case "quiz": return portal.getQuizzes(...args).then((rows) => rows.map(observeQuiz));
    case "announcement": return portal.getAnnouncements(...args).then((rows) => rows.map(observeAnnouncement));
  }
}

/** Diff + save + events in one transaction: either all of it happens or none of it. */
async function saveItems(deps: CycleDeps, course: Course, type: ItemType, observed: ObservedItem[], baseline: boolean): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const stored = await loadStoredItems(tx, course.id, type);
    const diff = diffItems(stored, observed, { baseline });
    await applyDiff(tx, course, type, stored, diff, deps.now());
    return diff.events.length;
  });
}

/**
 * Decides whether a page-level error may be skipped so the rest of the cycle continues.
 * A changed layout only affects that page. A dead portal or lost session stops the cycle.
 */
async function tolerate(deps: CycleDeps, err: unknown, where: string, problem: (code: string, where: string) => void, result: CycleResult): Promise<boolean> {
  if (isPortalError(err, "LAYOUT_CHANGED")) {
    problem("LAYOUT_CHANGED", where);
    deps.log.warn(`Page layout changed: ${where}`, err.details);
    await adminAlert(deps, "layout", "Bahria Alerts: a portal page changed", `The checker could not read "${where}" because the page no longer looks as expected.\n\nNo alerts are sent from pages it can't read. The parser needs an update.\n\nDetails: ${JSON.stringify(err.details)}`);
    return true;
  }
  if (isPortalError(err, "SURVEY_LOCK")) {
    await noteSurveyLock(deps, result);
    problem("SURVEY_LOCK", where);
    return true;
  }
  return false;
}

/** Tells everyone once when surveys start blocking the LMS. Cleared when the LMS opens again. */
async function noteSurveyLock(deps: CycleDeps, result: CycleResult): Promise<void> {
  if (await getState<boolean>(deps.db, STATE.surveyLock)) return;
  await deps.db.transaction(async (tx) => {
    await setState(tx, STATE.surveyLock, true, deps.now());
    await recordEvent(tx, { kind: "survey_lock", audience: "class", payload: {} });
  });
  result.stats.events += 1;
}

async function syncAttendance(deps: CycleDeps, portal: Portal): Promise<number> {
  const rows = await portal.getAttendance();
  const userId = deps.owner.id;
  return deps.db.transaction(async (tx) => {
    const prev = await tx.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId));
    const found = diffAttendance(prev, rows, { baseline: prev.length === 0 });
    for (const r of rows) {
      const values = { courseTitle: r.courseTitle, presentHours: r.presentHours, absentHours: r.absentHours, totalHours: r.totalHours, percentage: r.percentage, updatedAt: deps.now() };
      await tx.insert(attendanceSnapshots).values({ userId, courseCode: r.courseCode, ...values }).onConflictDoUpdate({ target: [attendanceSnapshots.userId, attendanceSnapshots.courseCode], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "owner", payload: e.payload });
    return found.length;
  });
}

async function syncResults(deps: CycleDeps, portal: Portal): Promise<number> {
  const rows = keyResults(await portal.getResults());
  const userId = deps.owner.id;
  return deps.db.transaction(async (tx) => {
    const prev = await tx.select().from(resultSnapshots).where(eq(resultSnapshots.userId, userId));
    const found = diffResults(prev, rows, { baseline: prev.length === 0 });
    for (const r of rows) {
      const values = { courseCode: r.courseCode, courseTitle: r.courseTitle, grade: r.grade, updatedAt: deps.now() };
      await tx.insert(resultSnapshots).values({ userId, resultKey: r.resultKey, ...values }).onConflictDoUpdate({ target: [resultSnapshots.userId, resultSnapshots.resultKey], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "owner", payload: e.payload });
    return found.length;
  });
}

async function createReminders(deps: CycleDeps): Promise<number> {
  const now = deps.now();
  const candidates = await loadReminderCandidates(deps.db, now, 24 * HOUR);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  let created = 0;
  for (const draft of planReminders(candidates, now)) {
    const item = byId.get(draft.itemId)!;
    const inserted = await deps.db.transaction((tx) =>
      recordEvent(
        tx,
        { kind: draft.kind, audience: "class", courseId: item.courseId, itemId: item.id, payload: { ...draft.payload, courseTitle: item.courseTitle }, dedupeKey: draft.dedupeKey },
        // The owner already submitted this one: no need to nag them. Everyone else still gets it.
        { skipUserIds: item.ownerSubmitted ? [deps.owner.id] : [] },
      ),
    );
    if (inserted) created += 1;
  }
  return created;
}

/** Emails the owner about a problem with the checker itself, at most once per topic every 6 hours. */
async function adminAlert(deps: CycleDeps, topic: string, subject: string, body: string, force = false): Promise<void> {
  const key = `admin_alert:${topic}`;
  const now = deps.now();
  const last = await getState<string>(deps.db, key);
  if (!force && last && now.getTime() - new Date(last).getTime() < ADMIN_ALERT_EVERY_MS) return;
  await setState(deps.db, key, now.toISOString(), now);
  try {
    const safe = body.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    await deps.mailer.send({ to: deps.owner.email, subject: `⚠️ ${subject}`, text: body, html: `<pre style="font-family:inherit;white-space:pre-wrap">${safe}</pre>` });
  } catch (err) {
    deps.log.error("Could not send the admin alert", { message: (err as Error).message });
  }
}
