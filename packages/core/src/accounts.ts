/*
 * Which student accounts sign in during a check, and why. Pure: no database, no network.
 *
 * Two jobs need a signed-in account:
 *   - Class pages (assignments, lecture notes, quizzes) of each course. Any one student taking the
 *     course can read them for everyone: that student is the course's "carrier" for this check.
 *   - Personal pages (attendance, results, submission state) of each student, on their own schedule.
 * One sign-in serves both, so a carrier whose personal check is due does it in the same visit.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Personal pages are read every 2 hours by day (8 am to 11 pm in Pakistan) and every 4 hours at night. */
export const PERSONAL_EVERY_DAY_MS = 2 * HOUR;
export const PERSONAL_EVERY_NIGHT_MS = 4 * HOUR;
/** While one of a student's assignments is due within this window... */
export const CRUNCH_WINDOW_MS = 4 * HOUR;
/** ...their submissions are re-read every check, so a 3-hour reminder never nags someone who just submitted. */
export const CRUNCH_EVERY_MS = 25 * MINUTE;

export type AccountStatus = "active" | "wrong_password" | "needs_signin";

export interface PlanAccount {
  userId: string;
  isOwner: boolean;
  status: AccountStatus;
  /** Teacher surveys block this student's LMS, so they can't carry class pages right now. */
  surveyLocked: boolean;
  nextCheckAt: Date;
  lastCheckedAt: Date | null;
  lastSignInAt: Date | null;
  /** Courses this student takes, as last seen on their own LMS. */
  courseIds: string[];
  /** One of their open assignments is due within CRUNCH_WINDOW_MS. */
  crunch: boolean;
}

export interface AccountRun {
  userId: string;
  /** Courses whose class pages this account reads for everyone this check. */
  carrierFor: string[];
  /** Read this student's own pages (attendance, results, submissions) too. */
  personal: boolean;
}

/** Enrollments are compared trimmed and upper-cased everywhere (storage, sign-in, sealing context). */
export const normaliseEnrollment = (e: string) => e.trim().toUpperCase();

/** Bahria enrollment numbers look like 02-134241-055 (campus, student, serial). */
export const ENROLLMENT_PATTERN = /^\d{2}-\d{5,7}-\d{3}$/;

const pktHour = (now: Date) => (now.getUTCHours() + 5) % 24;

export function nextPersonalCheckAt(now: Date, afterClass: Date | null = null): Date {
  const h = pktHour(now);
  const every = h >= 8 && h < 23 ? PERSONAL_EVERY_DAY_MS : PERSONAL_EVERY_NIGHT_MS;
  const regular = now.getTime() + every;
  // Sooner when one of their classes ends first, so the Today screen shows its mark soon after class.
  return new Date(afterClass && afterClass.getTime() > now.getTime() ? Math.min(regular, afterClass.getTime()) : regular);
}

export function personalDue(a: PlanAccount, now: Date): boolean {
  if (a.nextCheckAt.getTime() <= now.getTime()) return true;
  return a.crunch && (!a.lastCheckedAt || now.getTime() - a.lastCheckedAt.getTime() >= CRUNCH_EVERY_MS);
}

const usable = (a: PlanAccount) => a.status === "active";
const canCarry = (a: PlanAccount) => usable(a) && !a.surveyLocked;

/** Owner first (their account is the most watched), then whoever signed in successfully most recently. */
function carrierRank(a: PlanAccount, b: PlanAccount): number {
  if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
  const ta = a.lastSignInAt?.getTime() ?? -1;
  const tb = b.lastSignInAt?.getTime() ?? -1;
  if (ta !== tb) return tb - ta;
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

/**
 * Plans one check: the fewest carriers that cover every known course, then every other student
 * whose personal check is due (oldest first). Paused accounts never sign in.
 */
export function planAccountRuns(accounts: PlanAccount[], now: Date): AccountRun[] {
  const covered = new Set<string>();
  const runs: AccountRun[] = [];
  const planned = new Set<string>();

  for (const a of accounts.filter(canCarry).sort(carrierRank)) {
    const fresh = a.courseIds.filter((c) => !covered.has(c));
    if (fresh.length === 0) continue;
    for (const c of fresh) covered.add(c);
    runs.push({ userId: a.userId, carrierFor: fresh, personal: personalDue(a, now) });
    planned.add(a.userId);
  }

  // Courses that only survey-locked students take: one of them looks each check, so we notice
  // the moment the surveys are done instead of waiting for their personal schedule.
  for (const a of accounts.filter((x) => usable(x) && x.surveyLocked).sort(carrierRank)) {
    const fresh = a.courseIds.filter((c) => !covered.has(c));
    if (fresh.length === 0) continue;
    for (const c of fresh) covered.add(c);
    runs.push({ userId: a.userId, carrierFor: fresh, personal: personalDue(a, now) });
    planned.add(a.userId);
  }

  const due = accounts
    .filter((a) => usable(a) && !planned.has(a.userId) && personalDue(a, now))
    .sort((a, b) => a.nextCheckAt.getTime() - b.nextCheckAt.getTime());
  for (const a of due) runs.push({ userId: a.userId, carrierFor: [], personal: true });

  return runs;
}

/**
 * After a carrier failed, picks the untried account that covers most of the courses left uncovered.
 * Returns null when nobody else can read them this check.
 */
export function pickFallbackCarrier(accounts: PlanAccount[], uncovered: ReadonlySet<string>, tried: ReadonlySet<string>, now: Date): AccountRun | null {
  let best: { a: PlanAccount; courses: string[] } | null = null;
  for (const a of accounts.filter((x) => canCarry(x) && !tried.has(x.userId)).sort(carrierRank)) {
    const courses = a.courseIds.filter((c) => uncovered.has(c));
    if (courses.length > (best?.courses.length ?? 0)) best = { a, courses };
  }
  return best ? { userId: best.a.userId, carrierFor: best.courses, personal: personalDue(best.a, now) } : null;
}
