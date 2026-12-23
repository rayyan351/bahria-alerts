import { courseKey, resolveSurvey, type SurveyPrefs } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { isPortalError, surveyKey, type CmsSurveyForm, type CmsSurveyListItem } from "@bahria-alerts/portal-client";
import { and, desc, eq } from "drizzle-orm";
import type { CycleDeps, Portal } from "./cycle.js";
import { pgSafe, recordEvent, type Account } from "./store.js";

/*
 * The CMS teacher surveys (QA Surveys), which lock the LMS until they are done.
 *
 * On a visit where sign-in landed on the surveys:
 *  - the student's pending list is stored (one page), so the app can show it;
 *  - forms not seen before are opened (read-only) and their questions stored, so anyone can pick
 *    answers in the app before their own surveys are filled;
 *  - for a student who chose "Fill them for me" and confirmed their answers, pending surveys are
 *    filled one at a time, at the portal's pace, each confirmed by the CMS before the next.
 *
 * Never blind: a survey is only sent while the list shows it pending; one the CMS doesn't take stops
 * filling for that student (and tells them and the admin); a survey with a question we can't answer
 * is left for them, until they change their answers. `SURVEY_AUTOFILL=off` stops all filling.
 */

const { attendanceSnapshots, surveyForms, surveyPending, surveyPrefs, surveySubmissions } = schema;

/** At most this many surveys per visit (two portal requests each); the rest go at the next check. */
export const SURVEYS_PER_VISIT = 10;

export interface SurveyStepResult {
  pagesRead: number;
  events: number;
  /** Surveys sent and confirmed this visit. */
  filled: number;
  /** Surveys still pending after this visit. */
  remaining: number;
  /** Set when the CMS refused a survey: what the admin should be told. */
  adminNote: string | null;
}

type Prefs = typeof surveyPrefs.$inferSelect;

/** The student's survey settings, when "Fill them for me" is on, confirmed and not stopped. */
export async function activeAutoFill(deps: CycleDeps, userId: string): Promise<Prefs | null> {
  if (deps.surveyAutofill === false) return null;
  const [row] = await deps.db.select().from(surveyPrefs).where(eq(surveyPrefs.userId, userId));
  return row && row.mode === "auto" && row.confirmedAt && !row.stoppedReason ? row : null;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Stores a form's questions (shared by everyone) the first time it is seen, or when it changed. */
async function learnForm(deps: CycleDeps, form: CmsSurveyForm): Promise<void> {
  const now = deps.now();
  const questions = pgSafe(form.questions);
  await deps.db
    .insert(surveyForms)
    .values({ formName: pgSafe(form.formName), formNumber: form.formNumber, questions, seenAt: now })
    .onConflictDoUpdate({ target: surveyForms.formName, set: { formNumber: form.formNumber, questions, seenAt: now } });
}

async function savePending(deps: CycleDeps, userId: string, pending: CmsSurveyListItem[]): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.delete(surveyPending).where(eq(surveyPending.userId, userId));
    if (pending.length === 0) return;
    await tx.insert(surveyPending).values(
      pending.map((s) => pgSafe({ userId, surveyKey: surveyKey(s), semester: s.semester, formName: s.formName, courseLabel: s.courseLabel, seenAt: now })),
    ).onConflictDoNothing();
  });
}

/** Clears the pending list once the LMS opens again (the surveys are done, by whoever). */
export async function clearPendingSurveys(deps: CycleDeps, userId: string): Promise<void> {
  await deps.db.delete(surveyPending).where(eq(surveyPending.userId, userId));
}

async function log(deps: CycleDeps, userId: string, item: CmsSurveyListItem, preset: string, outcome: "accepted" | "not_accepted" | "unanswerable" | "error", detail: string | null) {
  await deps.db.insert(surveySubmissions).values(
    pgSafe({ userId, surveyKey: surveyKey(item), formName: item.formName, courseLabel: item.courseLabel, preset, outcome, detail, createdAt: deps.now() }),
  );
}

/**
 * Surveys this student is waiting on us for: skipped when their last try couldn't answer a question
 * and they haven't changed their answers since.
 */
async function blockedKeys(deps: CycleDeps, userId: string, prefsUpdatedAt: Date): Promise<Set<string>> {
  const rows = await deps.db
    .select({ key: surveySubmissions.surveyKey, outcome: surveySubmissions.outcome, at: surveySubmissions.createdAt })
    .from(surveySubmissions)
    .where(and(eq(surveySubmissions.userId, userId), eq(surveySubmissions.outcome, "unanswerable")))
    .orderBy(desc(surveySubmissions.createdAt));
  return new Set(rows.filter((r) => r.at > prefsUpdatedAt).map((r) => r.key));
}

/** The student's attendance per course title, for "how much of the course did you attend". */
async function attendanceByTitle(deps: CycleDeps, userId: string): Promise<Map<string, number>> {
  const rows = await deps.db.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId));
  return new Map(
    rows.filter((r) => r.totalHours > 0).map((r) => [norm(r.courseTitle), r.percentage ?? (100 * r.presentHours) / r.totalHours]),
  );
}

/**
 * Runs on a visit whose sign-in landed on the surveys. `fill` is the student's active "Fill them for
 * me" settings, or null to only read. `mayContinue` is checked before each survey (the run's budget).
 */
export async function handleSurveys(
  deps: CycleDeps,
  portal: Portal,
  a: Account,
  fill: Prefs | null,
  mayContinue: () => boolean,
  label: string,
): Promise<SurveyStepResult> {
  const result: SurveyStepResult = { pagesRead: 0, events: 0, filled: 0, remaining: 0, adminNote: null };
  const list = await portal.getSurveys();
  result.pagesRead += 1;
  let pending = list.filter((s) => s.evaluateUrl !== null);
  result.remaining = pending.length;
  await savePending(deps, a.userId, pending);

  // Learn forms nobody has seen yet (read-only), so students can choose answers in the app.
  const known = new Set((await deps.db.select({ name: surveyForms.formName }).from(surveyForms)).map((f) => f.name));
  if (!fill) {
    for (const item of pending) {
      if (known.has(item.formName) || !mayContinue()) continue;
      const form = await portal.openSurvey(item);
      result.pagesRead += 1;
      await learnForm(deps, form);
      known.add(item.formName);
    }
    return result;
  }

  const prefs = fill.prefs as SurveyPrefs;
  const blocked = await blockedKeys(deps, a.userId, fill.updatedAt);
  const attendance = await attendanceByTitle(deps, a.userId);
  const done = new Set<string>();

  for (const item of pending) {
    if (result.filled >= SURVEYS_PER_VISIT || !mayContinue()) break;
    const key = surveyKey(item);
    if (blocked.has(key)) continue;
    const presetName = prefs.courses[courseKey(item.courseLabel)]?.preset ?? prefs.base.preset;

    let form: CmsSurveyForm;
    try {
      form = await portal.openSurvey(item);
    } catch (err) {
      // A changed form: logged here, then the caller tolerates it (admin email) and moves on.
      if (isPortalError(err, "LAYOUT_CHANGED")) await log(deps, a.userId, item, presetName, "error", err.code);
      throw err;
    }
    result.pagesRead += 1;
    if (!known.has(form.formName)) {
      await learnForm(deps, form);
      known.add(form.formName);
    }

    const resolved = resolveSurvey(form, prefs, { courseKey: courseKey(item.courseLabel), attendancePercent: attendance.get(norm(form.courseTitle)) ?? null });
    if (resolved.unanswerable.length > 0) {
      const reason = resolved.unanswerable.some((u) => u.reason === "needs_about") ? "needs_about" : "unknown_question";
      await log(deps, a.userId, item, presetName, "unanswerable", `${reason}: question ${resolved.unanswerable.map((u) => u.number).join(", ")}`);
      if (await recordEvent(deps.db, {
        kind: "survey_needs_you", audience: "personal", userId: a.userId,
        payload: { reason, courseTitle: form.courseTitle, formName: form.formName },
        dedupeKey: `survey_needs_you:${a.userId}:${key}:${reason}:${fill.updatedAt.toISOString()}`,
      })) result.events += 1;
      continue;
    }

    try {
      const { remaining } = await portal.submitSurvey(item, form, resolved.answers);
      await log(deps, a.userId, item, presetName, "accepted", null);
      deps.log.info("Filled a teacher survey", { account: label, form: form.formNumber, remaining });
      result.filled += 1;
      result.remaining = remaining;
      done.add(key);
    } catch (err) {
      if (!isPortalError(err)) throw err;
      if (err.code === "SURVEY_NOT_ACCEPTED" || err.code === "SURVEY_ANSWERS_INVALID") {
        // Something about the form isn't what we expect: stop for this student, never resend blindly.
        await log(deps, a.userId, item, presetName, err.code === "SURVEY_NOT_ACCEPTED" ? "not_accepted" : "error", err.code);
        await deps.db.update(surveyPrefs).set({ stoppedReason: "not_accepted", updatedAt: deps.now() }).where(eq(surveyPrefs.userId, a.userId));
        if (await recordEvent(deps.db, {
          kind: "survey_needs_you", audience: "personal", userId: a.userId,
          payload: { reason: "not_accepted", courseTitle: form.courseTitle, formName: form.formName },
        })) result.events += 1;
        deps.log.warn("The CMS did not confirm a survey; filling stopped for this student", { account: label, code: err.code, ...err.details });
        result.adminNote = `The CMS did not confirm a teacher survey filled for ${label} (${err.code}). Filling stopped for that student, who was told to fill the rest on the CMS.\n\nDetails: ${JSON.stringify(err.details)}\n\nThe survey form may have changed (packages/portal-client/src/cms/surveys.ts).`;
        break;
      }
      // Network trouble or an expired session: unknown whether it went through. The next visit reads
      // the list again first, so it is only sent again if it is still pending.
      await log(deps, a.userId, item, presetName, "error", err.code);
      if (err.code === "PORTAL_UNAVAILABLE") throw err;
      break;
    }
  }

  if (done.size > 0) {
    pending = pending.filter((s) => !done.has(surveyKey(s)));
    await savePending(deps, a.userId, pending);
    if (await recordEvent(deps.db, { kind: "surveys_filled", audience: "personal", userId: a.userId, payload: { filled: done.size, remaining: result.remaining } })) {
      result.events += 1;
    }
  }
  return result;
}
