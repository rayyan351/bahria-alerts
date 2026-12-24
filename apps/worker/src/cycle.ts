import {
  classmatesToRead, diffAttendance, diffItems, markEventOf, nextPersonalCheckAt, observeAnnouncement, observeAssignment, observeLectureNote,
  nextAfterClassCheck, observeQuiz, pickFallbackCarrier, pickScouts, pktDay, planAccountRuns, planReminders, scheduleFromCredits, scheduleFromSlots,
  slotsForCourse, watchGroups, type AccountRun, type CourseSchedule, type ItemType, type ObservedItem, type PersonalEvent, type WatchStudent,
} from "@bahria-alerts/core";
import { schema, type Db } from "@bahria-alerts/db";
import { isPortalError, type BahriaPortalClient, type CmsCredentials, type CmsTimetableClass, type PortalErrorCode } from "@bahria-alerts/portal-client";
import { isVaultError, open } from "@bahria-alerts/vault";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { communityDue, seatingDue, studentsToTell, syncCommunity, syncResults, syncSeating } from "./exams.js";
import { activeAutoFill, clearPendingSurveys, handleSurveys } from "./surveys.js";
import type { Logger } from "./logger.js";
import { flushDeliveries } from "./notifier/deliver.js";
import type { Mailer } from "./notifier/mailer.js";
import type { Pusher } from "./notifier/pusher.js";
import type { WidgetWaker } from "./notifier/waker.js";
import {
  applyDiff, coursesWithDeadlineWithin, getLastCheck, getState, loadAccounts, loadReminderCandidates, loadStoredItems, recordEvent,
  saveEnrollments, saveItemStatus, sectionIdsByTitle, setState, submittedBy, updateAccount, upsertCourse, type Account, type Course, type User,
} from "./store.js";

const { attendanceSnapshots, checkRuns, events, timetableClasses, widgetKeys } = schema;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The timetable barely changes, so it is read at most once a day per student (one extra CMS page). */
export const TIMETABLE_EVERY_MS = 24 * HOUR;

/** The parts of BahriaPortalClient the cycle uses. Tests pass a scripted fake. One instance = one student's session. */
export type Portal = Pick<
  BahriaPortalClient,
  | "signIn" | "openLms" | "getLmsContext" | "getAssignments" | "getLectureNotes" | "getQuizzes" | "getAnnouncements" | "getAttendance" | "getResultSemesters"
  | "getTimetable" | "getExamSeating" | "getCommunityServices" | "getSurveys" | "openSurvey" | "submitSurvey"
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
  /** Wakes Android widgets after an attendance mark (Firebase). Absent when FCM_SERVICE_ACCOUNT isn't set. */
  waker?: WidgetWaker | undefined;
  log: Logger;
  now: () => Date;
  attendanceWarnBelow: number;
  /** No new student visit starts after this long, so a check always ends inside the function's time limit. */
  budgetMs?: number;
  /** false = SURVEY_AUTOFILL=off: nobody's surveys are filled, whatever they chose. */
  surveyAutofill?: boolean;
}

/** A visit stops starting new surveys after this long, so filling never eats the whole check. */
export const SURVEY_VISIT_BUDGET_MS = 3 * MINUTE;

/**
 * "full": the regular check (class pages, personal pages when due, then the mark watch).
 * "watch": only the mark watch, from the extra runs between the regular ones.
 */
export type CycleMode = "full" | "watch";

/** A watch-only run stops starting visits after this long, well before the next one is due (5 minutes). */
export const WATCH_BUDGET_MS = 3 * MINUTE;

export interface CycleResult {
  status: "ok" | "partial" | "failed" | "skipped";
  errorCode: PortalErrorCode | "UNEXPECTED" | null;
  stats: {
    accounts: number; coursesChecked: number; pagesRead: number; events: number; emailsSent: number; emailsFailed: number; pushSent: number; pushFailed: number;
    widgetsWoken: number; problems: string[];
  };
}

/** What this run learned about attendance, shared by the regular visits and the mark watch. */
interface AttendanceMemo {
  /** Students tried in this run (attendance read, or the sign-in failed): never looked at again in it. */
  read: Set<string>;
  /** Students whose attendance page was actually read in this run. */
  ok: Set<string>;
  /** Courses (attendance codes) with a new mark, per student. */
  marked: Map<string, Set<string>>;
}

function noteMarks(memo: AttendanceMemo, userId: string, found: PersonalEvent[]): Set<string> {
  const codes = new Set(found.filter((e) => e.kind === "attendance_marked").map((e) => String(e.payload.courseCode)));
  if (codes.size > 0) memo.marked.set(userId, new Set([...(memo.marked.get(userId) ?? []), ...codes]));
  return codes;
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

export async function runCycle(deps: CycleDeps, mode: CycleMode = "full"): Promise<CycleResult> {
  const { db, log } = deps;
  const startedAt = deps.now();
  const result: CycleResult = {
    status: "ok", errorCode: null,
    stats: { accounts: 0, coursesChecked: 0, pagesRead: 0, events: 0, emailsSent: 0, emailsFailed: 0, pushSent: 0, pushFailed: 0, widgetsWoken: 0, problems: [] },
  };
  const memo: AttendanceMemo = { read: new Set(), ok: new Set(), marked: new Map() };
  const [run] = await db.insert(checkRuns).values({ startedAt }).returning({ id: checkRuns.id });

  const problem: Problem = (code, where) => {
    result.stats.problems.push(`${code}@${where}`);
    if (result.status === "ok") result.status = "partial";
  };

  try {
    const budget = mode === "watch" ? WATCH_BUDGET_MS : (deps.budgetMs ?? DEFAULT_BUDGET_MS);
    const overBudget = () => deps.now().getTime() - startedAt.getTime() > budget;
    if (mode === "full") {
      await visitAccounts(deps, result, problem, startedAt, memo);
      await spreadSeating(deps, result, problem, memo, overBudget);
    }
    await watchMarks(deps, result, problem, memo, overBudget);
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

  // The alert is out: now refresh those students' home-screen widgets too.
  if (memo.marked.size > 0) result.stats.widgetsWoken = await wakeWidgets(deps, [...memo.marked.keys()]);

  if (result.status === "ok" && result.stats.accounts === 0) result.status = "skipped";
  await db.update(checkRuns).set({ finishedAt: deps.now(), status: result.status, errorCode: result.errorCode, stats: result.stats }).where(eq(checkRuns.id, run!.id));
  log.info(`Cycle ${result.status}`, { ...result.stats, errorCode: result.errorCode });
  return result;
}

/** Plans who signs in, visits them in order, then finds stand-in carriers for any course left unread. */
async function visitAccounts(deps: CycleDeps, result: CycleResult, problem: Problem, startedAt: Date, memo: AttendanceMemo): Promise<void> {
  const accounts = await loadAccounts(deps.db, startedAt);
  const byId = new Map(accounts.map((a) => [a.userId, a]));
  const plan = planAccountRuns(accounts, startedAt);
  const state: VisitState = { scanned: new Set(), tried: new Set(), planned: new Set(plan.flatMap((r) => r.carrierFor)) };
  const uncovered = new Set<string>();
  const overBudget = () => deps.now().getTime() - startedAt.getTime() > (deps.budgetMs ?? DEFAULT_BUDGET_MS);

  const visit = async (run: AccountRun) => {
    await visitAccount(deps, byId.get(run.userId)!, run, state, result, problem, memo);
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
async function visitAccount(deps: CycleDeps, a: Account, run: AccountRun, state: VisitState, result: CycleResult, problem: Problem, memo: AttendanceMemo): Promise<void> {
  const { db, log } = deps;
  const label = labelOf(a);
  state.tried.add(a.userId);
  result.stats.accounts += 1;

  // Signed in to (or tried) in this run: the mark watch won't sign in again for them until the next.
  memo.read.add(a.userId);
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
  let surveysPending: boolean;
  try {
    ({ surveysPending } = await portal.signIn(creds));
  } catch (err) {
    if (isPortalError(err, "LOGIN_FAILED")) {
      await noteLoginFailure(deps, a);
      problem("LOGIN_FAILED", label);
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
    try {
      const found = await syncAttendance(deps, portal, a.userId);
      result.stats.events += found.length;
      result.stats.pagesRead += 1;
      noteMarks(memo, a.userId, found);
      memo.ok.add(a.userId);
      await updateAccount(db, a.userId, { attendanceCheckedAt: now }, now);
    } catch (err) {
      await tolerated(err, `attendance:${label}`);
      personalOk = false;
    }
    try {
      result.stats.events += await syncResults(deps, portal, a.userId);
      result.stats.pagesRead += 1;
    } catch (err) {
      await tolerated(err, `results:${label}`);
      personalOk = false;
    }
    // Community service hours: like the seating plan, never holds up the rest of the visit.
    if (await communityDue(deps, a.userId)) {
      try {
        result.stats.events += await syncCommunity(deps, portal, a.userId);
        result.stats.pagesRead += 1;
      } catch (err) {
        const code = await tolerate(deps, a, err, `community:${label}`, problem, result);
        if (!code) {
          if (!isPortalError(err)) throw err;
          log.warn("Could not read community services", { account: label, code: err.code });
        }
      }
    }
  }

  // ----- the exam seating plan: on any visit, so whoever reads the class pages notices when it comes out -----
  if (await seatingDue(deps, a.userId)) await readSeating(deps, portal, a, result, problem);

  // ----- teacher surveys: they lock the LMS, never the CMS pages. After the personal pages, so
  // the attendance question is answered from attendance read just now. -----
  let fillingLeft = false;
  if (surveysPending) {
    const fill = await activeAutoFill(deps, a.userId);
    let remaining: number | null = null;
    // Read the list on their own visits (for the app), and on every visit while we fill for them.
    if (fill || run.personal) {
      const visitStart = deps.now().getTime();
      try {
        const step = await handleSurveys(deps, portal, a, fill, () => deps.now().getTime() - visitStart < SURVEY_VISIT_BUDGET_MS, label);
        result.stats.pagesRead += step.pagesRead;
        result.stats.events += step.events;
        remaining = step.remaining;
        fillingLeft = fill !== null && step.remaining > 0 && step.adminNote === null;
        if (step.adminNote) await adminAlert(deps, "survey", "Bahria Alerts: a survey wasn't accepted", step.adminNote);
      } catch (err) {
        if (!isPortalError(err) || err.code === "PORTAL_UNAVAILABLE") throw err;
        if (!(await tolerate(deps, a, err, `surveys:${label}`, problem, result))) log.warn("Could not read the teacher surveys", { account: label, code: err.code });
      }
    }
    if (remaining !== 0) {
      // Filling for them: the "filled" / "needs you" alerts say it all, so the lock itself is silent.
      await noteSurveyLock(deps, a, result, { silent: fill !== null });
      problem("SURVEY_LOCK", label);
      locked = true;
      lastError = "SURVEY_LOCK";
      personalOk = false; // their submissions (on the LMS) can't be read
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
      await clearPendingSurveys(deps, a.userId);
    }

    const ctx = await withReauth(() => portal.getLmsContext());
    const semester = ctx.semesters.find((s) => s.selected) ?? ctx.semesters[0]!;
    // The LMS ids are opaque tokens now (17 Nov 2026): each course's section comes from the timetable.
    const sectionOf = await sectionIdsByTitle(db, a.userId, semester.code);
    const mine: Course[] = [];
    let unmatched = 0;
    for (const c of ctx.courses) {
      const offeredCourseId = c.offeredCourseId ?? sectionOf(c.title);
      if (!offeredCourseId) {
        unmatched += 1;
        continue;
      }
      mine.push(await upsertCourse(db, { semesterCode: semester.code, semesterEncodedId: semester.encodedId, offeredCourseId, encodedId: c.encodedId, title: c.title }));
    }
    if (unmatched > 0) {
      // Not knowing a course's section is no reason to drop the student from it: keep what we had.
      log.warn("Some LMS courses couldn't be matched to a class section; they are skipped this time", { account: label, unmatched });
      problem("COURSE_UNMATCHED", label);
    } else {
      await saveEnrollments(db, a.userId, mine.map((c) => c.id), now);
      a.courseIds = mine.map((c) => c.id);
    }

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
    {
      lastErrorCode: lastError,
      ...(run.personal ? { nextCheckAt: nextPersonalCheckAt(now, afterClass), ...(personalOk ? { lastCheckedAt: now } : {}) } : {}),
      // Surveys still to fill for them: carry on at the very next check.
      ...(fillingLeft ? { nextCheckAt: now } : {}),
    },
    now,
  );
}

/**
 * The mark watch (packages/core/src/watch.ts): for each class waiting for its attendance mark, one
 * student is looked at; when their class is marked, everyone else in it is read straight away.
 * Classmates of anyone whose mark the regular visits already found this run come first.
 */
async function watchMarks(deps: CycleDeps, result: CycleResult, problem: Problem, memo: AttendanceMemo, overBudget: () => boolean): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  // Paused accounts never sign in. Survey-locked ones do: the surveys block the LMS, not attendance.
  const accounts = (await loadAccounts(db, now)).filter((a) => a.status === "active");
  if (accounts.length === 0) return;
  const ids = accounts.map((a) => a.userId);
  const { weekDay, midnight } = pktDay(now);
  const slots = await db.select().from(timetableClasses).where(and(inArray(timetableClasses.userId, ids), eq(timetableClasses.weekDay, weekDay)));
  if (slots.length === 0) return;

  const [marks, checked] = await Promise.all([
    db.select({ userId: events.userId, createdAt: events.createdAt, payload: events.payload }).from(events)
      .where(and(inArray(events.userId, ids), eq(events.kind, "attendance_marked"), gte(events.createdAt, midnight))),
    db.select({ userId: schema.portalAccounts.userId, at: schema.portalAccounts.attendanceCheckedAt }).from(schema.portalAccounts).where(inArray(schema.portalAccounts.userId, ids)),
  ]);
  const checkedAt = new Map(checked.map((c) => [c.userId, c.at]));
  const students: WatchStudent[] = accounts.map((a) => ({
    userId: a.userId,
    slots: slots.filter((s) => s.userId === a.userId),
    marks: marks.flatMap((m) => (m.userId === a.userId ? (markEventOf(m.payload, m.createdAt) ?? []) : [])),
    attendanceCheckedAt: checkedAt.get(a.userId) ?? null,
  }));

  const groups = watchGroups(students, now);
  if (groups.length === 0) return;
  const byId = new Map(accounts.map((a) => [a.userId, a]));
  let queue = [...[...memo.marked].flatMap(([userId, codes]) => classmatesToRead(groups, userId, codes)), ...pickScouts(groups, students, now, memo.ok, memo.read)];

  // Each pass tries new students only, so this ends: when a scout can't sign in, the next pass
  // picks someone else from that class.
  while (queue.length > 0) {
    while (queue.length > 0) {
      const userId = queue.shift()!;
      if (memo.read.has(userId)) continue;
      if (overBudget()) {
        deps.log.info("Mark watch: out of time, the rest wait for the next run", { left: new Set(queue.filter((q) => !memo.read.has(q))).size + 1 });
        return;
      }
      const codes = await watchVisit(deps, byId.get(userId)!, memo, result, problem);
      if (codes.size > 0) queue.unshift(...classmatesToRead(groups, userId, codes));
    }
    queue = pickScouts(groups, students, now, memo.ok, memo.read);
  }
}

/**
 * Reads one signed-in student's seating plan. Never holds up the rest of a visit: a failure is logged
 * (and, for a changed page, emailed to the admin) and the page is tried again next time.
 */
async function readSeating(deps: CycleDeps, portal: Portal, a: Account, result: CycleResult, problem: Problem): Promise<void> {
  const label = labelOf(a);
  try {
    const seating = await syncSeating(deps, portal, a.userId);
    result.stats.events += seating.events;
    result.stats.pagesRead += 1;
    if (seating.unreadable) {
      await adminAlert(
        deps, "seating", "Bahria Alerts: a seating plan it can't read",
        "A student's exam seating plan is published, but not in the layout the checker knows. They were alerted, and the app shows them the page's own tables (or tells them to open the CMS if it had none).\n\nThe seating plan reader needs an update (packages/portal-client/src/cms/seating.ts and packages/core/src/seating.ts).",
      );
    }
  } catch (err) {
    const code = await tolerate(deps, a, err, `seating:${label}`, problem, result);
    if (code) return;
    if (!isPortalError(err)) throw err;
    deps.log.warn("Could not read the seating plan", { account: label, code: err.code });
  }
}

/** Someone's seating plan is out: everyone still without one is looked at now, not at their next personal check. */
async function spreadSeating(deps: CycleDeps, result: CycleResult, problem: Problem, memo: AttendanceMemo, overBudget: () => boolean): Promise<void> {
  const waiting = (await studentsToTell(deps)).filter((id) => !memo.read.has(id));
  if (waiting.length === 0) return;
  const byId = new Map((await loadAccounts(deps.db, deps.now())).filter((a) => a.status === "active").map((a) => [a.userId, a]));
  for (const userId of waiting) {
    const a = byId.get(userId);
    if (!a) continue;
    if (overBudget()) {
      deps.log.info("Seating plans: out of time, the rest wait for the next check");
      return;
    }
    const portal = await quickSignIn(deps, a, memo, result, problem);
    if (!portal) continue;
    await updateAccount(deps.db, a.userId, { loginFailures: 0, lastSignInAt: deps.now() }, deps.now());
    await readSeating(deps, portal, a, result, problem);
  }
}

/** Signs one student in for a quick look at a single CMS page. Null when they can't be signed in (already handled). */
async function quickSignIn(deps: CycleDeps, a: Account, memo: AttendanceMemo, result: CycleResult, problem: Problem): Promise<Portal | null> {
  const label = labelOf(a);
  memo.read.add(a.userId);
  result.stats.accounts += 1;

  const pw = resolvePassword(deps, a);
  if ("skip" in pw) {
    problem("VAULT_KEY", label);
    return null;
  }
  if ("pause" in pw) {
    await pauseAccount(deps, a, "needs_signin");
    problem("NEEDS_SIGNIN", label);
    return null;
  }

  const portal = deps.createPortal();
  try {
    await portal.signIn({ enrollment: a.enrollment, password: pw.password, campusId: a.campusId });
    return portal;
  } catch (err) {
    if (!isPortalError(err, "LOGIN_FAILED")) throw err;
    await noteLoginFailure(deps, a);
    problem("LOGIN_FAILED", label);
    return null;
  }
}

/** A quick look at one student's attendance page: sign in, read it, done. Returns the courses newly marked. */
async function watchVisit(deps: CycleDeps, a: Account, memo: AttendanceMemo, result: CycleResult, problem: Problem): Promise<Set<string>> {
  const { db } = deps;
  const label = labelOf(a);
  const portal = await quickSignIn(deps, a, memo, result, problem);
  if (!portal) return new Set();

  const now = deps.now();
  a.loginFailures = 0;
  a.lastSignInAt = now;
  try {
    const found = await syncAttendance(deps, portal, a.userId);
    result.stats.pagesRead += 1;
    result.stats.events += found.length;
    await updateAccount(db, a.userId, { loginFailures: 0, lastSignInAt: now, attendanceCheckedAt: now }, now);
    memo.ok.add(a.userId);
    return noteMarks(memo, a.userId, found);
  } catch (err) {
    await updateAccount(db, a.userId, { loginFailures: 0, lastSignInAt: now }, now);
    if (!(await tolerate(deps, a, err, `attendance:${label}`, problem, result))) throw err;
    return new Set();
  }
}

/** Sends a silent "refresh" to the widgets of these students. Never fails the check. */
async function wakeWidgets(deps: CycleDeps, userIds: string[]): Promise<number> {
  if (!deps.waker) return 0;
  try {
    const rows = await deps.db.select({ token: widgetKeys.pushToken }).from(widgetKeys).where(and(inArray(widgetKeys.userId, userIds), isNotNull(widgetKeys.pushToken)));
    const tokens = [...new Set(rows.map((r) => r.token!))];
    if (tokens.length === 0) return 0;
    const r = await deps.waker.wake(tokens);
    if (r.gone.length > 0) await deps.db.update(widgetKeys).set({ pushToken: null }).where(inArray(widgetKeys.pushToken, r.gone));
    if (r.failed > 0) deps.log.warn("Some widgets could not be woken", { failed: r.failed });
    return r.sent;
  } catch (err) {
    deps.log.warn("Could not wake widgets", { message: (err as Error).message });
    return 0;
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
async function noteSurveyLock(deps: CycleDeps, a: Account, result: CycleResult, opts: { silent: boolean } = { silent: false }): Promise<void> {
  if (a.surveyLockedAt) return;
  const now = deps.now();
  a.surveyLockedAt = now;
  a.surveyLocked = true;
  await deps.db.transaction(async (tx) => {
    await updateAccount(tx, a.userId, { surveyLockedAt: now }, now);
    if (!opts.silent) await recordEvent(tx, { kind: "survey_lock", audience: "personal", userId: a.userId, payload: {} });
  });
  if (!opts.silent) result.stats.events += 1;
}

/**
 * Reads the student's attendance and, once a day, their timetable, which says how many hours a week
 * each course meets (and so how many may be missed this semester). A timetable that can't be read
 * never blocks attendance: the last known hours stay, else credit hours stand in.
 */
async function syncAttendance(deps: CycleDeps, portal: Portal, userId: string): Promise<PersonalEvent[]> {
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
    // Stamped with the checker's clock: the Today screen and the mark watch compare it with class times.
    for (const r of rows) {
      const s = schedules.get(r.courseCode) ?? null;
      const values = {
        courseTitle: r.courseTitle, presentHours: r.presentHours, absentHours: r.absentHours, totalHours: r.totalHours, percentage: r.percentage, updatedAt: now,
        creditHours: r.creditHours || null, weeklyHours: s?.weeklyHours ?? null, sessionHours: s?.sessionHours ?? null, scheduleSource: s?.source ?? null,
        scheduleCheckedAt: checkedAt.get(r.courseCode) ?? null,
      };
      await tx.insert(attendanceSnapshots).values({ userId, courseCode: r.courseCode, ...values }).onConflictDoUpdate({ target: [attendanceSnapshots.userId, attendanceSnapshots.courseCode], set: values });
    }
    for (const e of found) await recordEvent(tx, { kind: e.kind, audience: "personal", userId, payload: e.payload, createdAt: now });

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
    return found;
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
