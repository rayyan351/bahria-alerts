import {
  diffAttendance, diffItems, diffResults, keyResults, nextPersonalCheckAt, observeAnnouncement, observeAssignment, observeLectureNote,
  nextAfterClassCheck, observeQuiz, pickFallbackCarrier, planAccountRuns, planReminders, scheduleFromCredits, scheduleFromSlots, slotsForCourse,
  type AccountRun, type CourseSchedule, type ItemType, type ObservedItem,
} from "@bahria-alerts/core";
import { schema, type Db } from "@bahria-alerts/db";
import { isPortalError, type BahriaPortalClient, type CmsCredentials, type CmsTimetableClass, type PortalErrorCode } from "@bahria-alerts/portal-client";
import { isVaultError, open } from "@bahria-alerts/vault";
import { eq } from "drizzle-orm";
import type { Logger } from "./logger.js";
import { flushDeliveries } from "./notifier/deliver.js";
import type { Mailer } from "./notifier/mailer.js";
import type { Pusher } from "./notifier/pusher.js";
import {
  applyDiff, coursesWithDeadlineWithin, getLastCheck, getState, loadAccounts, loadReminderCandidates, loadStoredItems, recordEvent,
  saveEnrollments, saveItemStatus, setState, submittedBy, updateAccount, upsertCourse, type Account, type Course, type User,
} from "./store.js";

const { attendanceSnapshots, checkRuns, resultSnapshots, timetableClasses } = schema;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The timetable barely changes, so it is read at most once a day per student (one extra CMS page). */
export const TIMETABLE_EVERY_MS = 24 * HOUR;

/** The parts of BahriaPortalClient the cycle uses. Tests pass a scripted fake. One instance = one student's session. */
export type Portal = Pick<
  BahriaPortalClient,
  "signIn" | "openLms" | "getLmsContext" | "getAssignments" | "getLectureNotes" | "getQuizzes" | "getAnnouncements" | "getAttendance" | "getResults" | "getTimetable"
>;

export interface CycleDeps {
  db: Db;
  createPortal: () => Portal;
  /** Runs the service and gets admin warnings about the checker itself. */
  owner: User;
  /** The owner's CMS password from env. When set, it is used for the owner's account instead of a sealed one. */
  ownerPassword: string | undefined;
  /** Vault private keys (more than one during a key rotation). Needed to open classmates' sealed passwords. */
  vaultKeys: string[];
  mailer: Mailer;
  /** Absent when no VAPID keys are set: push deliveries then wait. */
  pusher?: Pusher | undefined;
  log: Logger;
  now: () => Date;
  attendanceWarnBelow: number;
  /** No new student visit starts after this long, so a check always ends inside the function's time limit. */
  budgetMs?: number;
}

export interface CycleResult {
  status: "ok" | "partial" | "failed" | "skipped";
  errorCode: PortalErrorCode | "UNEXPECTED" | null;
  stats: { accounts: number; coursesChecked: number; pagesRead: number; events: number; emailsSent: number; emailsFailed: number; pushSent: number; pushFailed: number; problems: string[] };
}

/** How often each kind of page is read. Assignments are the product; the rest change rarely. */
const REFRESH_EVERY_MS: Record<ItemType, number> = { assignment: 0, lecture: 6 * HOUR, quiz: 24 * HOUR, announcement: 24 * HOUR };

/** Two wrong-password answers in a row and that account stops trying, so the CMS never locks it. */
export const MAX_LOGIN_FAILURES = 2;
/** A student's own submissions are re-read for courses with a deadline this close, so reminders skip them once they submit. */
const SUBMISSION_WINDOW_MS = 26 * HOUR;
const DEFAULT_BUDGET_MS = 9 * MINUTE;
const ADMIN_ALERT_EVERY_MS = 6 * HOUR;

type Problem = (code: string, where: string) => void;

/** What one check has done so far, shared by every account visit in it. */
interface VisitState {
  /** Courses whose class pages were read this check. */
  scanned: Set<string>;
  /** Accounts that already signed in (or tried to) this check. */
  tried: Set<string>;
  /** Courses some planned visit is going to read. Anything else an account finds, it reads itself. */
  planned: Set<string>;
}

export async function runCycle(deps: CycleDeps): Promise<CycleResult> {
  const { db, log } = deps;
  const startedAt = deps.now();
  const result: CycleResult = { status: "ok", errorCode: null, stats: { accounts: 0, coursesChecked: 0, pagesRead: 0, events: 0, emailsSent: 0, emailsFailed: 0, pushSent: 0, pushFailed: 0, problems: [] } };
  const [run] = await db.insert(checkRuns).values({ startedAt }).returning({ id: checkRuns.id });

  const problem: Problem = (code, where) => {
    result.stats.problems.push(`${code}@${where}`);
    if (result.status === "ok") result.status = "partial";
  };

  try {
    await visitAccounts(deps, result, problem, startedAt);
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
    Object.assign(result.stats, await flushDeliveries(db, { mailer: deps.mailer, pusher: deps.pusher }, { now: deps.now(), attendanceWarnBelow: deps.attendanceWarnBelow }, log));
  } catch (err) {
    log.error("Reminders or delivery failed", { message: (err as Error).message });
    if (result.status === "ok") result.status = "partial";
  }

  if (result.status === "ok" && result.stats.accounts === 0) result.status = "skipped";
  await db.update(checkRuns).set({ finishedAt: deps.now(), status: result.status, errorCode: result.errorCode, stats: result.stats }).where(eq(checkRuns.id, run!.id));
  log.info(`Cycle ${result.status}`, { ...result.stats, errorCode: result.errorCode });
  return result;
}

/** Plans who signs in, visits them in order, then finds stand-in carriers for any course left unread. */
async function visitAccounts(deps: CycleDeps, result: CycleResult, problem: Problem, startedAt: Date): Promise<void> {
  const accounts = await loadAccounts(deps.db, startedAt);
  const byId = new Map(accounts.map((a) => [a.userId, a]));
  const plan = planAccountRuns(accounts, startedAt);
  const state: VisitState = { scanned: new Set(), tried: new Set(), planned: new Set(plan.flatMap((r) => r.carrierFor)) };
  const uncovered = new Set<string>();
  const overBudget = () => deps.now().getTime() - startedAt.getTime() > (deps.budgetMs ?? DEFAULT_BUDGET_MS);

  const visit = async (run: AccountRun) => {
    await visitAccount(deps, byId.get(run.userId)!, run, state, result, problem);
    for (const c of run.carrierFor) if (!state.scanned.has(c)) uncovered.add(c);
    for (const c of state.scanned) uncovered.delete(c);
  };

  for (const run of plan) {
    if (overBudget()) {
      problem("TIME_BUDGET", `${plan.length - state.tried.size} visits left for next check`);
      return;
    }
    await visit(run);
  }

  // A carrier couldn't read its courses (wrong password, survey lock...): someone else in them steps in.
  while (uncovered.size > 0 && !overBudget()) {
    const fallback = pickFallbackCarrier(accounts, uncovered, state.tried, deps.now());
    if (!fallback) break;
    deps.log.info("Using a stand-in account for class pages", { courses: fallback.carrierFor.length });
    await visit(fallback);
  }
  if (uncovered.size > 0) problem("NO_CARRIER", `${uncovered.size} course(s)`);
}

/** A label for logs and problems that doesn't reveal who the student is. */
const labelOf = (a: Account) => (a.isOwner ? "owner" : `acct:${a.userId.slice(0, 8)}`);

type PasswordResult = { password: string } | { skip: "config" } | { pause: true };

function resolvePassword(deps: CycleDeps, a: Account): PasswordResult {
  if (a.isOwner && deps.ownerPassword) return { password: deps.ownerPassword };
  if (!a.sealedPassword) return { pause: true };
  // A missing or unknown key is OUR configuration problem: never make students sign in again for it.
  if (deps.vaultKeys.length === 0) return { skip: "config" };
  try {
    return { password: open(deps.vaultKeys, a.sealedPassword, a.enrollment) };
  } catch (err) {
    if (isVaultError(err) && (err.code === "UNKNOWN_KEY" || err.code === "BAD_KEY")) return { skip: "config" };
    deps.log.warn("A stored password could not be opened", { account: labelOf(a), code: isVaultError(err) ? err.code : "UNEXPECTED" });
    return { pause: true };
  }
}

/**
 * One student's visit: sign in once, then read their own pages (if due), the class pages of the
 * courses they carry, and their submission state for deadlines coming up.
 * Throws only for problems that affect everyone (portal down); everything else stays with this account.
 */
async function visitAccount(deps: CycleDeps, a: Account, run: AccountRun, state: VisitState, result: CycleResult, problem: Problem): Promise<void> {
  const { db, log } = deps;
  const label = labelOf(a);
  state.tried.add(a.userId);
  result.stats.accounts += 1;

  const pw = resolvePassword(deps, a);
  if ("skip" in pw) {
    problem("VAULT_KEY", label);
    await adminAlert(deps, "vault", "Bahria Alerts can't open stored passwords", "CREDENTIALS_PRIVATE_KEY is missing or doesn't match the key the passwords were sealed with.\n\nNobody was asked to sign in again. Fix the setting and redeploy.");
    return;
  }
  if ("pause" in pw) {
    await pauseAccount(deps, a, "needs_signin");
    problem("NEEDS_SIGNIN", label);
    return;
  }

  const creds: CmsCredentials = { enrollment: a.enrollment, password: pw.password, campusId: a.campusId };
  const portal = deps.createPortal();
  try {
    await portal.signIn(creds);
  } catch (err) {
    if (isPortalError(err, "LOGIN_FAILED")) {
      await noteLoginFailure(deps, a);
      problem("LOGIN_FAILED", label);
      return;
    }
    if (isPortalError(err, "SURVEY_LOCK")) {
      await noteSurveyLock(deps, a, result);
      problem("SURVEY_LOCK", label);
      return;
    }
    throw err;
  }

  const now = deps.now();
  a.loginFailures = 0;
  a.lastSignInAt = now;
  await updateAccount(db, a.userId, { loginFailures: 0, lastSignInAt: now }, now);

  let personalOk = true;
  let lastError: string | null = null;
  let locked = false;
  const tolerated = async (err: unknown, where: string): Promise<void> => {
    const code = await tolerate(deps, a, err, where, problem, result);
    if (!code) throw err;
    if (code === "SURVEY_LOCK") locked = true;
    lastError = code;
  };

  // The CMS session can expire mid-visit. Sign in again once per visit; the sign-in itself is never retried.
  let reauthUsed = false;
  const withReauth = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (!isPortalError(err, "SESSION_EXPIRED") || reauthUsed) throw err;
      reauthUsed = true;
      await portal.signIn(creds);
      await portal.openLms();
      return fn();
    }
  };

  // ----- their own CMS pages -----
  if (run.personal) {
    for (const [name, sync] of [["attendance", syncAttendance], ["results", syncResults]] as const) {
      try {
        result.stats.events += await sync(deps, portal, a.userId);
        result.stats.pagesRead += 1;
      } catch (err) {
        await tolerated(err, `${name}:${label}`);
        personalOk = false;
      }
    }
  }

  // ----- LMS -----
  let lmsOpen = false;
  if (!locked) {
    try {
      await portal.openLms();
      lmsOpen = true;
    } catch (err) {
      if (isPortalError(err, "SURVEY_LOCK")) {
        await noteSurveyLock(deps, a, result);
        problem("SURVEY_LOCK", label);
        lastError = "SURVEY_LOCK";
      } else if (isPortalError(err, "LMS_HANDOFF_FAILED")) {
        problem("LMS_HANDOFF_FAILED", label);
        log.warn("Could not open the LMS for this account", { account: label, ...err.details });
        lastError = "LMS_HANDOFF_FAILED";
      } else {
        throw err;
      }
      personalOk = false;
    }
  }

  if (lmsOpen) {
    if (a.surveyLockedAt) {
      a.surveyLockedAt = null;
      a.surveyLocked = false;
      await updateAccount(db, a.userId, { surveyLockedAt: null }, now);
    }

    const ctx = await withReauth(() => portal.getLmsContext());
    const semester = ctx.semesters.find((s) => s.selected) ?? ctx.semesters[0]!;
    const mine: Course[] = [];
    for (const c of ctx.courses) {
      mine.push(await upsertCourse(db, { semesterCode: semester.code, semesterEncodedId: semester.encodedId, offeredCourseId: c.offeredCourseId, encodedId: c.encodedId, title: c.title }));
    }
    await saveEnrollments(db, a.userId, mine.map((c) => c.id), now);
    a.courseIds = mine.map((c) => c.id);

    // ----- class pages of the courses this account carries -----
    const statusFresh = new Set<string>();
    for (const course of mine) {
      if (locked) break;
      const carry = run.carrierFor.includes(course.id) || !state.planned.has(course.id);
      if (!carry || state.scanned.has(course.id)) continue;
      result.stats.coursesChecked += 1;

      for (const type of ["assignment", "lecture", "quiz", "announcement"] as const) {
        if (locked) break;
        const last = await getLastCheck(db, course.id, type);
        if (last && now.getTime() - last.getTime() < REFRESH_EVERY_MS[type]) continue;
        try {
          const observed = await withReauth(() => fetchItems(portal, type, course));
          result.stats.pagesRead += 1;
          result.stats.events += await saveItems(deps, course, type, observed, last === null);
          if (type === "assignment") {
            await saveItemStatus(db, a.userId, course.id, observed, now);
            statusFresh.add(course.id);
          }
        } catch (err) {
          await tolerated(err, `${type}:${course.title}`);
        }
      }
      // A page that is broken for this account is broken for everyone: no point in a stand-in.
      if (!locked) state.scanned.add(course.id);
    }

    // ----- their own submissions, for deadlines coming up -----
    if (run.personal && !locked) {
      const due = await coursesWithDeadlineWithin(db, mine.filter((c) => !statusFresh.has(c.id)).map((c) => c.id), now, SUBMISSION_WINDOW_MS);
      for (const course of mine.filter((c) => due.has(c.id))) {
        if (locked) break;
        try {
          const observed = await withReauth(() => fetchItems(portal, "assignment", course));
          result.stats.pagesRead += 1;
          await saveItemStatus(db, a.userId, course.id, observed, now);
        } catch (err) {
          await tolerated(err, `submissions:${label}`);
          personalOk = false;
        }
      }
    }
    if (locked) personalOk = false;
  }

  // Next personal check: the regular one, or sooner, 15 minutes after their next class ends.
  const afterClass = run.personal ? nextAfterClassCheck(await db.select().from(timetableClasses).where(eq(timetableClasses.userId, a.userId)), now) : null;
  await updateAccount(
    db,
    a.userId,
    { lastErrorCode: lastError, ...(run.personal ? { nextCheckAt: nextPersonalCheckAt(now, afterClass), ...(personalOk ? { lastCheckedAt: now } : {}) } : {}) },
    now,
  );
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
 * Decides whether a page-level error may be skipped so the rest of the visit continues.
 * Returns the code it tolerated, or null when the error must stop the check.
 */
async function tolerate(deps: CycleDeps, a: Account, err: unknown, where: string, problem: Problem, result: CycleResult): Promise<"LAYOUT_CHANGED" | "SURVEY_LOCK" | null> {
  if (isPortalError(err, "LAYOUT_CHANGED")) {
    problem("LAYOUT_CHANGED", where);
    deps.log.warn(`Page layout changed: ${where}`, err.details);
    await adminAlert(deps, "layout", "Bahria Alerts: a portal page changed", `The checker could not read "${where}" because the page no longer looks as expected.\n\nNo alerts are sent from pages it can't read. The parser needs an update.\n\nDetails: ${JSON.stringify(err.details)}`);
    return "LAYOUT_CHANGED";
  }
  if (isPortalError(err, "SURVEY_LOCK")) {
    await noteSurveyLock(deps, a, result);
    problem("SURVEY_LOCK", where);
    return "SURVEY_LOCK";
  }
  return null;
}

/** Counts a wrong-password answer. The second in a row pauses the account and tells the student. */
async function noteLoginFailure(deps: CycleDeps, a: Account): Promise<void> {
  const now = deps.now();
  const failures = a.loginFailures + 1;
  a.loginFailures = failures;
  await updateAccount(deps.db, a.userId, { loginFailures: failures, lastErrorCode: "LOGIN_FAILED" }, now);
  if (failures >= MAX_LOGIN_FAILURES) await pauseAccount(deps, a, "wrong_password");
}

/** Stops signing in to this account until the student signs in again on the web app, and tells them once. */
async function pauseAccount(deps: CycleDeps, a: Account, status: "wrong_password" | "needs_signin"): Promise<void> {
  const now = deps.now();
  a.status = status;
  await deps.db.transaction(async (tx) => {
    await updateAccount(tx, a.userId, { status, lastErrorCode: status === "wrong_password" ? "LOGIN_FAILED" : "NEEDS_SIGNIN" }, now);
    // The owner gets the more detailed admin email below instead.
    if (!a.isOwner) await recordEvent(tx, { kind: "account_paused", audience: "personal", userId: a.userId, payload: { reason: status } });
  });
  if (a.isOwner) {
    await adminAlert(
      deps,
      "login",
      "Bahria Alerts can't sign in to your CMS account",
      status === "wrong_password"
        ? `The CMS rejected your saved password ${a.loginFailures} times in a row, so your checks are paused to avoid locking the account.\n\nClassmates' accounts keep working. Update BAHRIA_PASSWORD (and redeploy), then run "pnpm resume".`
        : `Your stored password could not be opened.\n\nSet BAHRIA_PASSWORD, then run "pnpm resume".`,
      true,
    );
  }
}

/** Tells the student once when teacher surveys start blocking their LMS. Cleared when their LMS opens again. */
async function noteSurveyLock(deps: CycleDeps, a: Account, result: CycleResult): Promise<void> {
  if (a.surveyLockedAt) return;
  const now = deps.now();
  a.surveyLockedAt = now;
  a.surveyLocked = true;
  await deps.db.transaction(async (tx) => {
    await updateAccount(tx, a.userId, { surveyLockedAt: now }, now);
    await recordEvent(tx, { kind: "survey_lock", audience: "personal", userId: a.userId, payload: {} });
  });
  result.stats.events += 1;
}

/**
 * Reads the student's attendance and, once a day, their timetable, which says how many hours a week
 * each course meets (and so how many may be missed this semester). A timetable that can't be read
 * never blocks attendance: the last known hours stay, else credit hours stand in.
 */
async function syncAttendance(deps: CycleDeps, portal: Portal, userId: string): Promise<number> {
  const rows = await portal.getAttendance();
  const now = deps.now();
  const before = new Map((await deps.db.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId))).map((p) => [p.courseCode, p]));
  const due = rows.some((r) => {
    const at = before.get(r.courseCode)?.scheduleCheckedAt;
    return !at || now.getTime() - at.getTime() >= TIMETABLE_EVERY_MS;
  });

  let slots: CmsTimetableClass[] | null = null;
  if (due && rows.length > 0) {
    try {
      slots = (await portal.getTimetable()).classes;
    } catch (err) {
      if (isPortalError(err, "SESSION_EXPIRED")) throw err;
      deps.log.warn("Could not read the timetable; using the last known or credit hours", { code: isPortalError(err) ? err.code : "UNEXPECTED" });
    }
  }

  const schedules = new Map<string, CourseSchedule | null>();
  const checkedAt = new Map<string, Date | null>();
  for (const r of rows) {
    const old = before.get(r.courseCode);
    const credits = () => scheduleFromCredits(r.creditHours, r.offeredCourseTitle || r.courseTitle);
    if (slots) {
      schedules.set(r.courseCode, scheduleFromSlots(slotsForCourse(r, slots)) ?? credits());
      checkedAt.set(r.courseCode, now);
    } else if (old?.weeklyHours && (old.scheduleSource === "timetable" || old.scheduleSource === "credits")) {
      schedules.set(r.courseCode, { weeklyHours: old.weeklyHours, sessionHours: old.sessionHours, source: old.scheduleSource });
      checkedAt.set(r.courseCode, old.scheduleCheckedAt);
    } else {
      schedules.set(r.courseCode, credits());
      checkedAt.set(r.courseCode, old?.scheduleCheckedAt ?? null);
    }
  }

  return deps.db.transaction(async (tx) => {
    const prev = await tx.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId));
    const found = diffAttendance(prev, rows, { baseline: prev.length === 0, schedules });
    for (const r of rows) {
      const s = schedules.get(r.courseCode) ?? null;
      const values = {
        courseTitle: r.courseTitle, presentHours: r.presentHours, absentHours: r.absentHours, totalHours: r.totalHours, percentage: r.percentage, updatedAt: now,
        creditHours: r.creditHours || null, weeklyHours: s?.weeklyHours ?? null, sessionHours: s?.sessionHours ?? null, scheduleSource: s?.source ?? null,
        scheduleCheckedAt: checkedAt.get(r.courseCode) ?? null,
      };
      await tx.insert(attendanceSnapshots).values({ userId, courseCode: r.courseCode, ...values }).onConflictDoUpdate({ target: [attendanceSnapshots.userId, attendanceSnapshots.courseCode], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload });

    // A fresh timetable replaces their stored class times (for the Today screen and after-class checks).
    if (slots) {
      const codeOf = new Map<CmsTimetableClass, string>();
      for (const r of rows) for (const s of slotsForCourse(r, slots)) codeOf.set(s, r.courseCode);
      await tx.delete(timetableClasses).where(eq(timetableClasses.userId, userId));
      if (slots.length > 0) {
        await tx.insert(timetableClasses).values(
          slots.map((s) => ({
            userId, weekDay: s.weekDay, startMinute: s.startMinute, minutes: s.minutes, offeredCourseId: s.offeredCourseId,
            courseTitle: s.courseTitle, courseCode: codeOf.get(s) ?? null, room: s.room,
          })),
        );
      }
    }
    return found.length;
  });
}

async function syncResults(deps: CycleDeps, portal: Portal, userId: string): Promise<number> {
  const rows = keyResults(await portal.getResults());
  return deps.db.transaction(async (tx) => {
    const prev = await tx.select().from(resultSnapshots).where(eq(resultSnapshots.userId, userId));
    const found = diffResults(prev, rows, { baseline: prev.length === 0 });
    for (const r of rows) {
      const values = { courseCode: r.courseCode, courseTitle: r.courseTitle, grade: r.grade, updatedAt: deps.now() };
      await tx.insert(resultSnapshots).values({ userId, resultKey: r.resultKey, ...values }).onConflictDoUpdate({ target: [resultSnapshots.userId, resultSnapshots.resultKey], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload });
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
    const inserted = await deps.db.transaction(async (tx) =>
      recordEvent(
        tx,
        { kind: draft.kind, audience: "class", courseId: item.courseId, itemId: item.id, payload: { ...draft.payload, courseTitle: item.courseTitle }, dedupeKey: draft.dedupeKey },
        // Whoever already submitted (as their own LMS shows it) is not reminded.
        { skipUserIds: await submittedBy(tx, item.id) },
      ),
    );
    if (inserted) created += 1;
  }
  return created;
}

/** Emails the owner about a problem with the checker itself, at most once per topic every 6 hours. */
async function adminAlert(deps: CycleDeps, topic: string, subject: string, body: string, force = false): Promise<void> {
  if (!deps.owner.email) return;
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
