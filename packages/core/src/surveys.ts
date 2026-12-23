import type { SurveyQuestion } from "@bahria-alerts/portal-client";

/*
 * How a student's survey answers are worked out, for "Fill them for me". Pure: no I/O, no clock.
 *
 * A student picks a preset (or their own answers) once, optionally changes it for single courses,
 * and answers the few questions no preset can (the "about you" block of the course questionnaire).
 * Answers are stored by option LABEL and question key, never by the form's option values (those
 * differ per question and per page), and matched to the form when it is filled.
 *
 * Anything that can't be answered with certainty is reported instead of guessed: such a survey is
 * left for the student to fill on the CMS.
 */

/** The agree/disagree scale both known forms use (verified live, 23 Dec 2026). */
export const LIKERT = ["Strongly Agree", "Agree", "Uncertain", "Disagree", "Strongly Disagree"] as const;
export type LikertLabel = (typeof LIKERT)[number];

export const SURVEY_PRESETS = ["agree", "mixed_positive", "neutral"] as const;
export type SurveyPreset = (typeof SURVEY_PRESETS)[number];

export const PRESET_INFO: Record<SurveyPreset, { label: string; description: string }> = {
  agree: { label: "Agree to all", description: "Every agree/disagree question answered “Agree”." },
  mixed_positive: { label: "Mixed positive", description: "Mostly “Agree”, with “Strongly Agree” on about a third of the questions." },
  neutral: { label: "Neutral", description: "Every agree/disagree question answered “Uncertain”." },
};

/** The attendance question's choices, best first. */
export const ATTENDANCE_BANDS = [">80%", "61-80%", "41-60%", "21-40%", "<21%"] as const;
export type AttendanceBand = (typeof ATTENDANCE_BANDS)[number];

/** The questions no preset can answer: Form-1's "Demographic Information (Optional)" block, which is required anyway. */
export const ABOUT_QUESTIONS = {
  study: { match: /full\s*\/\s*part\s*time/i, label: "Full or part time study", options: ["Full Time", "Part Time"] },
  disabled: { match: /disabled/i, label: "Do you consider yourself to be disabled?", options: ["No", "Yes"] },
  gender: { match: /^gender$/i, label: "Gender", options: ["Male", "Female"] },
  ageGroup: { match: /age group/i, label: "Age group (years)", options: ["Less than 22", "22-29", "Over 29"] },
  campus: { match: /^campus$/i, label: "Campus", options: ["Distance Learning", "Collaborative"] },
} as const;
export type AboutKey = keyof typeof ABOUT_QUESTIONS;
export type AboutMe = { [K in AboutKey]: (typeof ABOUT_QUESTIONS)[K]["options"][number] };

/** One set of answers: a preset, plus the student's own picks and comments over it. */
export interface SurveyAnswerSet {
  preset: SurveyPreset;
  /** Question key (see `questionKey`) → agree/disagree label, over the preset. */
  picks?: Record<string, string>;
  /** Question key → comment text. Comment boxes are left empty otherwise. */
  comments?: Record<string, string>;
}

/** A course's changes: without a preset, the base preset applies. */
export type CourseAnswerSet = Omit<SurveyAnswerSet, "preset"> & { preset?: SurveyPreset };

export interface SurveyPrefs {
  /** Used for every survey. */
  base: SurveyAnswerSet;
  /** Changes for single courses, by `courseKey`. A preset there replaces the base preset; picks and comments are added over the base ones. */
  courses: Record<string, CourseAnswerSet>;
  /** Null until the student has answered them; needed only for forms that ask. */
  about: AboutMe | null;
  /** "auto" = from the student's own attendance in that course (else ">80%"). */
  attendance: "auto" | AttendanceBand;
}

export interface SurveyFormShape {
  formName: string;
  formNumber: number | null;
  questions: SurveyQuestion[];
}

export interface SurveyContext {
  /** Which per-course changes apply: `courseKey(item.courseLabel)`. */
  courseKey: string;
  /** The student's attendance in this course, 0-100, when known. */
  attendancePercent: number | null;
}

export type AnswerSource = "preset" | "yours" | "attendance" | "about" | "empty";

export interface ResolvedLine {
  number: number;
  group: string;
  text: string;
  kind: "choice" | "text";
  /** The option label or comment to send; null = nothing (an optional question left out). */
  answer: string | null;
  source: AnswerSource;
}

export type Unanswerable = { number: number; text: string; reason: "needs_about" | "unknown_question" };

export interface ResolvedSurvey {
  lines: ResolvedLine[];
  /** Ready for the form: question name → option value or text. Empty when `unanswerable` isn't. */
  answers: Record<string, string>;
  unanswerable: Unanswerable[];
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Identifies a question across courses and page loads: the form, its section and its wording. */
export const questionKey = (form: Pick<SurveyFormShape, "formName" | "formNumber">, q: Pick<SurveyQuestion, "group" | "text">) =>
  `${form.formNumber !== null ? `F${form.formNumber}` : norm(form.formName)}|${norm(q.group)}|${norm(q.text)}`;

/** Identifies a course on the survey list ("On-Campus Data Structures … Morning"), whatever the token. */
export const courseKey = (courseLabel: string) => norm(courseLabel);

/**
 * The course name to show for a survey-list label. The list writes "On-Campus <title> <class>"; the
 * student's known course titles (from attendance) find where the title ends.
 */
export function surveyCourseName(courseLabel: string, knownTitles: readonly string[]): string {
  const label = courseLabel.replace(/^On-Campus\s+/i, "").trim();
  const match = [...knownTitles].sort((a, b) => b.length - a.length).find((t) => norm(label).startsWith(norm(t)));
  return match ?? label;
}

const isLikert = (q: SurveyQuestion) =>
  q.options.length === LIKERT.length && LIKERT.every((l) => q.options.some((o) => norm(o.label) === norm(l)));
const isAttendance = (q: SurveyQuestion) => /attendance/i.test(q.text) && q.options.length > 0 && q.options.every((o) => /%/.test(o.label));

export type QuestionRole = "likert" | "attendance" | "about" | "text" | "other";

/** How resolveSurvey answers a question: a preset or own pick (likert, other), attendance, "about you", or a comment. */
export function questionRole(q: SurveyQuestion): QuestionRole {
  if (q.kind === "text") return "text";
  if (isLikert(q)) return "likert";
  if (isAttendance(q)) return "attendance";
  if ((Object.keys(ABOUT_QUESTIONS) as AboutKey[]).some((k) => ABOUT_QUESTIONS[k].match.test(q.text.trim()))) return "about";
  return "other";
}

/** Small, stable string hash (FNV-1a), so "mixed" answers are the same every time they're shown or sent. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function presetAnswer(preset: SurveyPreset, key: string): LikertLabel {
  if (preset === "neutral") return "Uncertain";
  if (preset === "mixed_positive") return hash(key) % 3 === 0 ? "Strongly Agree" : "Agree";
  return "Agree";
}

export function attendanceBand(percent: number): AttendanceBand {
  if (percent > 80) return ">80%";
  if (percent > 60) return "61-80%";
  if (percent > 40) return "41-60%";
  if (percent > 20) return "21-40%";
  return "<21%";
}

const optionFor = (q: SurveyQuestion, label: string) => q.options.find((o) => norm(o.label) === norm(label));

/** Works out every answer for one survey from the student's choices. */
export function resolveSurvey(form: SurveyFormShape, prefs: SurveyPrefs, ctx: SurveyContext): ResolvedSurvey {
  const course = prefs.courses[ctx.courseKey];
  const preset = course?.preset ?? prefs.base.preset;
  const pickFor = (key: string) => course?.picks?.[key] ?? prefs.base.picks?.[key];
  const commentFor = (key: string) => (course?.comments?.[key] ?? prefs.base.comments?.[key] ?? "").trim();

  const lines: ResolvedLine[] = [];
  const answers: Record<string, string> = {};
  const unanswerable: Unanswerable[] = [];
  const give = (q: SurveyQuestion, answer: string | null, source: AnswerSource, value?: string) => {
    lines.push({ number: q.number, group: q.group, text: q.text, kind: q.kind, answer, source });
    if (value !== undefined) answers[q.name] = value;
  };

  for (const q of form.questions) {
    const key = questionKey(form, q);

    if (q.kind === "text") {
      const text = commentFor(key).slice(0, q.maxLength ?? undefined);
      if (!text && q.required) unanswerable.push({ number: q.number, text: q.text, reason: "unknown_question" });
      give(q, text || null, text ? "yours" : "empty", text);
      continue;
    }

    if (isLikert(q)) {
      const own = pickFor(key);
      const label = own && optionFor(q, own) ? own : presetAnswer(preset, key);
      give(q, label, own && optionFor(q, own) ? "yours" : "preset", optionFor(q, label)!.value);
      continue;
    }

    if (isAttendance(q)) {
      const band = prefs.attendance === "auto" ? (ctx.attendancePercent !== null ? attendanceBand(ctx.attendancePercent) : ">80%") : prefs.attendance;
      const option = optionFor(q, band);
      if (option) {
        give(q, option.label, "attendance", option.value);
        continue;
      }
    }

    const about = (Object.keys(ABOUT_QUESTIONS) as AboutKey[]).find((k) => ABOUT_QUESTIONS[k].match.test(q.text.trim()));
    if (about) {
      const option = prefs.about ? optionFor(q, prefs.about[about]) : undefined;
      if (option) {
        give(q, option.label, "about", option.value);
        continue;
      }
      if (q.required) unanswerable.push({ number: q.number, text: q.text, reason: prefs.about ? "unknown_question" : "needs_about" });
      give(q, null, "empty");
      continue;
    }

    // A choice we don't recognise: only the student's own pick for it, if it is one of the options.
    const own = pickFor(key);
    const option = own ? optionFor(q, own) : undefined;
    if (option) give(q, option.label, "yours", option.value);
    else {
      if (q.required) unanswerable.push({ number: q.number, text: q.text, reason: "unknown_question" });
      give(q, null, "empty");
    }
  }

  return { lines, answers: unanswerable.length ? {} : answers, unanswerable };
}

/** True when the form asks the "about you" questions (the course questionnaire does). */
export const asksAboutMe = (form: SurveyFormShape) =>
  form.questions.some((q) => (Object.keys(ABOUT_QUESTIONS) as AboutKey[]).some((k) => ABOUT_QUESTIONS[k].match.test(q.text.trim())));
