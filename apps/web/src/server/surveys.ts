import {
  ABOUT_QUESTIONS, asksAboutMe, ATTENDANCE_BANDS, courseKey, LIKERT, PRESET_INFO, questionKey, questionRole, resolveSurvey, SURVEY_PRESETS, surveyCourseName,
  type AboutKey, type QuestionRole, type ResolvedLine, type SurveyPreset, type SurveyPrefs, type Unanswerable,
} from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import type { SurveyQuestion } from "@bahria-alerts/portal-client";
import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { WebDeps } from "./deps.js";

/*
 * The teacher surveys screen: what's pending, how the student wants them filled, and a preview of
 * exactly what would be sent. The checker does the filling (apps/worker/src/surveys.ts); this side
 * only stores the student's choice. Personal: answers and history are only ever shown to them.
 */

const { attendanceSnapshots, portalAccounts, surveyForms, surveyPending, surveyPrefs, surveySubmissions } = schema;
const HISTORY_MS = 60 * 24 * 3_600_000;

export const DEFAULT_PREFS: SurveyPrefs = { base: { preset: "agree" }, courses: {}, about: null, attendance: "auto" };

/** "Course evaluation" for Survey Form-1, "Teacher evaluation" for Form-10, else the form's own name. */
export function formKind(formName: string, formNumber: number | null): string {
  if (formNumber === 1) return "Course evaluation";
  if (formNumber === 10) return "Teacher evaluation";
  return formName.replace(/\s*\(Survey Form-\d+\)\s*$/i, "");
}

export interface SurveyFormView {
  formName: string;
  kind: string;
  /** Questions in order, grouped by the form's sections. */
  groups: { name: string; questions: { key: string; number: number; text: string; role: QuestionRole; required: boolean; options: string[]; maxLength: number | null }[] }[];
}

export interface PendingSurveyView {
  key: string;
  courseKey: string;
  course: string;
  kind: string;
  formName: string;
}

export interface SurveysView {
  /** Teacher surveys block their LMS right now. */
  locked: boolean;
  mode: "manual" | "auto";
  confirmedAt: string | null;
  stoppedReason: string | null;
  prefs: SurveyPrefs;
  pending: PendingSurveyView[];
  forms: SurveyFormView[];
  /** Some form they'll get asks the "about you" questions. */
  needsAbout: boolean;
  presets: { id: SurveyPreset; label: string; description: string }[];
  about: { key: AboutKey; label: string; options: string[] }[];
  attendanceBands: string[];
  likert: string[];
  history: { course: string; kind: string; outcome: string; at: string }[];
}

type FormRow = typeof surveyForms.$inferSelect;
const asForm = (f: FormRow) => ({ formName: f.formName, formNumber: f.formNumber, questions: f.questions as SurveyQuestion[] });

function formView(f: FormRow): SurveyFormView {
  const form = asForm(f);
  const groups: SurveyFormView["groups"] = [];
  for (const q of form.questions) {
    let g = groups.at(-1);
    if (!g || g.name !== q.group) groups.push((g = { name: q.group, questions: [] }));
    g.questions.push({ key: questionKey(form, q), number: q.number, text: q.text, role: questionRole(q), required: q.required, options: q.options.map((o) => o.label), maxLength: q.maxLength });
  }
  return { formName: f.formName, kind: formKind(f.formName, f.formNumber), groups };
}

async function load(deps: WebDeps, userId: string) {
  const [[account], [prefsRow], pending, forms, attendance] = await Promise.all([
    deps.db.select({ surveyLockedAt: portalAccounts.surveyLockedAt }).from(portalAccounts).where(eq(portalAccounts.userId, userId)),
    deps.db.select().from(surveyPrefs).where(eq(surveyPrefs.userId, userId)),
    deps.db.select().from(surveyPending).where(eq(surveyPending.userId, userId)),
    deps.db.select().from(surveyForms),
    deps.db.select().from(attendanceSnapshots).where(eq(attendanceSnapshots.userId, userId)),
  ]);
  const titles = attendance.map((a) => a.courseTitle);
  const percentByTitle = new Map(
    attendance.filter((a) => a.totalHours > 0).map((a) => [a.courseTitle.toLowerCase(), a.percentage ?? (100 * a.presentHours) / a.totalHours]),
  );
  return { account, prefsRow, pending, forms, titles, percentByTitle };
}

export async function getSurveys(deps: WebDeps, userId: string): Promise<SurveysView> {
  const { account, prefsRow, pending, forms, titles } = await load(deps, userId);
  const since = new Date(deps.now().getTime() - HISTORY_MS);
  const history = await deps.db
    .select()
    .from(surveySubmissions)
    .where(and(eq(surveySubmissions.userId, userId), gte(surveySubmissions.createdAt, since)))
    .orderBy(desc(surveySubmissions.createdAt))
    .limit(40);
  const formByName = new Map(forms.map((f) => [f.formName, f]));
  const kindOf = (name: string) => formKind(name, formByName.get(name)?.formNumber ?? (Number(/Form-(\d+)/i.exec(name)?.[1]) || null));

  // The forms they'll meet: those on their list, else every form seen so far.
  const relevant = pending.length > 0 ? forms.filter((f) => pending.some((p) => p.formName === f.formName)) : forms;
  const order = (f: FormRow) => f.formNumber ?? 99;

  return {
    locked: account?.surveyLockedAt != null,
    mode: prefsRow?.mode === "auto" ? "auto" : "manual",
    confirmedAt: prefsRow?.confirmedAt?.toISOString() ?? null,
    stoppedReason: prefsRow?.stoppedReason ?? null,
    prefs: (prefsRow?.prefs as SurveyPrefs | undefined) ?? DEFAULT_PREFS,
    pending: pending
      .map((p) => ({ key: p.surveyKey, courseKey: courseKey(p.courseLabel), course: surveyCourseName(p.courseLabel, titles), kind: kindOf(p.formName), formName: p.formName }))
      .sort((a, b) => a.course.localeCompare(b.course) || a.kind.localeCompare(b.kind)),
    forms: [...relevant].sort((a, b) => order(a) - order(b)).map(formView),
    needsAbout: relevant.some((f) => asksAboutMe(asForm(f))) || pending.some((p) => /Form-1\)/.test(p.formName)),
    presets: SURVEY_PRESETS.map((id) => ({ id, ...PRESET_INFO[id] })),
    about: (Object.keys(ABOUT_QUESTIONS) as AboutKey[]).map((key) => ({ key, label: ABOUT_QUESTIONS[key].label, options: [...ABOUT_QUESTIONS[key].options] })),
    attendanceBands: [...ATTENDANCE_BANDS],
    likert: [...LIKERT],
    history: history.map((h) => ({ course: surveyCourseName(h.courseLabel, titles), kind: kindOf(h.formName), outcome: h.outcome, at: h.createdAt.toISOString() })),
  };
}

export interface SurveyPreview {
  key: string;
  course: string;
  kind: string;
  lines: ResolvedLine[];
  unanswerable: Unanswerable[];
}

/**
 * Exactly what would be sent for each pending survey with these answers (the checker uses the same
 * rules). With nothing pending yet, one example per known form.
 */
export async function previewSurveys(deps: WebDeps, userId: string, prefs: SurveyPrefs): Promise<SurveyPreview[]> {
  const { pending, forms, titles, percentByTitle } = await load(deps, userId);
  const byName = new Map(forms.map((f) => [f.formName, f]));
  const targets = pending.length > 0
    ? pending.flatMap((p) => {
        const f = byName.get(p.formName);
        return f ? [{ key: p.surveyKey, label: p.courseLabel, form: f }] : [];
      })
    : forms.map((f) => ({ key: f.formName, label: "", form: f }));

  return targets.map(({ key, label, form }) => {
    const course = label ? surveyCourseName(label, titles) : "Any course";
    const r = resolveSurvey(asForm(form), prefs, { courseKey: courseKey(label), attendancePercent: percentByTitle.get(course.toLowerCase()) ?? null });
    return { key, course, kind: formKind(form.formName, form.formNumber), lines: r.lines, unanswerable: r.unanswerable };
  });
}

// ---------- input ----------

const key = z.string().min(1).max(400);
const answerSet = z.object({
  preset: z.enum(SURVEY_PRESETS),
  picks: z.record(key, z.string().trim().min(1).max(80)).optional(),
  comments: z.record(key, z.string().max(1000, "Keep each comment under 1,000 characters.")).optional(),
});
const about = z.object(
  Object.fromEntries((Object.keys(ABOUT_QUESTIONS) as AboutKey[]).map((k) => [k, z.enum(ABOUT_QUESTIONS[k].options as unknown as [string, ...string[]])])) as Record<AboutKey, z.ZodEnum>,
);

export const prefsInput = z
  .object({
    base: answerSet,
    courses: z.record(key, answerSet.extend({ preset: z.enum(SURVEY_PRESETS).optional() })),
    about: about.nullable(),
    attendance: z.union([z.literal("auto"), z.enum(ATTENDANCE_BANDS)]),
  })
  .refine((p) => Object.keys(p.courses).length <= 40, "Too many courses.")
  .refine((p) => [p.base, ...Object.values(p.courses)].every((s) => Object.keys(s.picks ?? {}).length + Object.keys(s.comments ?? {}).length <= 200), "Too many answers.");

export const saveInput = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("manual"), prefs: prefsInput.optional() }),
  // Turning filling on needs the student's explicit go-ahead, after seeing the answers.
  z.object({ mode: z.literal("auto"), prefs: prefsInput, confirm: z.literal(true, { message: "Check the answers and confirm first." }) }),
]);
export type SaveInput = z.infer<typeof saveInput>;

/** Stores the student's choice. Saving again also restarts filling after it stopped. */
export async function saveSurveyPrefs(deps: WebDeps, userId: string, input: SaveInput): Promise<void> {
  const now = deps.now();
  const [existing] = await deps.db.select({ prefs: surveyPrefs.prefs }).from(surveyPrefs).where(eq(surveyPrefs.userId, userId));
  const prefs = (input.prefs as SurveyPrefs | undefined) ?? (existing?.prefs as SurveyPrefs | undefined) ?? DEFAULT_PREFS;
  const values = {
    mode: input.mode, prefs, stoppedReason: null, updatedAt: now,
    confirmedAt: input.mode === "auto" ? now : null,
  };
  await deps.db.insert(surveyPrefs).values({ userId, ...values }).onConflictDoUpdate({ target: surveyPrefs.userId, set: values });
  if (input.mode === "auto") {
    // Surveys waiting: fill them at the very next check instead of their next regular one.
    await deps.db.update(portalAccounts).set({ nextCheckAt: now, updatedAt: now }).where(and(eq(portalAccounts.userId, userId), isNotNull(portalAccounts.surveyLockedAt)));
  }
}
