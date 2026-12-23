import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSurveySubmission, parseSurveyForm, type CmsSurveyForm, type SurveyQuestion } from "@bahria-alerts/portal-client";
import { describe, expect, it } from "vitest";
import {
  activityKey, asksAboutMe, attendanceBand, courseKey, describeEvent, diffCommunity, presetAnswer, questionKey, questionRole, resolveSurvey, surveyCourseName,
  type AboutMe, type CommunityActivity, type SurveyPrefs,
} from "../src/index.js";

/** The scrubbed live captures from portal-client (23 Dec 2026). */
const fixture = (name: string): CmsSurveyForm =>
  parseSurveyForm({
    url: "https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v=x",
    body: readFileSync(fileURLToPath(new URL(`../../portal-client/test/fixtures/cms/${name}`, import.meta.url)), "utf8"),
  });
const FORM10 = fixture("survey-form-10.html");
const FORM1 = fixture("survey-form-1.html");

const ME: AboutMe = { study: "Full Time", disabled: "No", gender: "Female", ageGroup: "Less than 22", campus: "Collaborative" };
const prefs = (over: Partial<SurveyPrefs> = {}): SurveyPrefs => ({ base: { preset: "agree" }, courses: {}, about: ME, attendance: "auto", ...over });
const ctx = { courseKey: courseKey("On-Campus Linear Algebra BS (XX)-1 (A) Morning"), attendancePercent: 92 };
const labelOf = (form: CmsSurveyForm, number: number, answers: Record<string, string>) => {
  const q = form.questions.find((x) => x.number === number)!;
  return q.options.find((o) => o.value === answers[q.name])?.label ?? answers[q.name];
};
const opts = { now: new Date("2026-12-23T10:00:00Z"), attendanceWarnBelow: 75 };

describe("resolveSurvey: teacher evaluation (Form-10)", () => {
  it("'Agree to all' answers every agree/disagree question, leaves comments empty, and the form takes it", () => {
    const r = resolveSurvey(FORM10, prefs(), ctx);
    expect(r.unanswerable).toEqual([]);
    expect(r.lines.filter((l) => l.kind === "choice").every((l) => l.answer === "Agree" && l.source === "preset")).toBe(true);
    expect(r.lines.filter((l) => l.kind === "text").map((l) => [l.answer, l.source])).toEqual([[null, "empty"], [null, "empty"]]);
    expect(() => buildSurveySubmission(FORM10, r.answers)).not.toThrow();
    expect(labelOf(FORM10, 1, r.answers)).toBe("Agree");
  });

  it("'Neutral' answers Uncertain; 'Mixed positive' mixes in Strongly Agree, the same way every time", () => {
    expect(resolveSurvey(FORM10, prefs({ base: { preset: "neutral" } }), ctx).lines[0]!.answer).toBe("Uncertain");
    const a = resolveSurvey(FORM10, prefs({ base: { preset: "mixed_positive" } }), ctx);
    const b = resolveSurvey(FORM10, prefs({ base: { preset: "mixed_positive" } }), ctx);
    expect(a.answers).toEqual(b.answers);
    const strong = a.lines.filter((l) => l.answer === "Strongly Agree").length;
    expect(strong).toBeGreaterThan(0);
    expect(strong).toBeLessThan(18);
    expect(a.lines.filter((l) => l.kind === "choice").every((l) => l.answer === "Agree" || l.answer === "Strongly Agree")).toBe(true);
  });

  it("the student's own picks and comments win over the preset; a course's changes win over both", () => {
    const q9 = FORM10.questions.find((q) => q.number === 9)!;
    const comment = FORM10.questions.find((q) => q.kind === "text")!;
    const p = prefs({
      base: { preset: "agree", picks: { [questionKey(FORM10, q9)]: "Disagree" }, comments: { [questionKey(FORM10, comment)]: "Explains clearly." } },
      courses: { [ctx.courseKey]: { preset: "neutral", picks: { [questionKey(FORM10, q9)]: "Strongly Disagree" } } },
    });
    const elsewhere = resolveSurvey(FORM10, p, { ...ctx, courseKey: "other" });
    expect(labelOf(FORM10, 1, elsewhere.answers)).toBe("Agree");
    expect(labelOf(FORM10, 9, elsewhere.answers)).toBe("Disagree");
    expect(elsewhere.answers[comment.name]).toBe("Explains clearly.");

    const here = resolveSurvey(FORM10, p, ctx);
    expect(labelOf(FORM10, 1, here.answers)).toBe("Uncertain"); // the course's preset
    expect(labelOf(FORM10, 9, here.answers)).toBe("Strongly Disagree"); // the course's pick
    expect(here.answers[comment.name]).toBe("Explains clearly."); // the base comment still applies
    expect(here.lines.find((l) => l.number === 9)!.source).toBe("yours");
  });

  it("a pick that isn't one of the options falls back to the preset", () => {
    const q1 = FORM10.questions[0]!;
    const r = resolveSurvey(FORM10, prefs({ base: { preset: "agree", picks: { [questionKey(FORM10, q1)]: "Maybe" } } }), ctx);
    expect(r.lines[0]).toMatchObject({ answer: "Agree", source: "preset" });
  });
});

describe("resolveSurvey: course evaluation (Form-1)", () => {
  it("answers attendance from the student's own attendance, and the 'about you' block from their answers", () => {
    expect(asksAboutMe(FORM1)).toBe(true);
    expect(asksAboutMe(FORM10)).toBe(false);
    const r = resolveSurvey(FORM1, prefs(), { ...ctx, attendancePercent: 74.5 });
    expect(r.unanswerable).toEqual([]);
    expect(labelOf(FORM1, 5, r.answers)).toBe("61-80%");
    expect([39, 40, 42, 43, 44].map((n) => labelOf(FORM1, n, r.answers))).toEqual(["Full Time", "No", "Female", "Less than 22", "Collaborative"]);
    expect(r.answers[FORM1.questions.find((q) => q.text === "Domicile")!.name]).toBe("");
    expect(() => buildSurveySubmission(FORM1, r.answers)).not.toThrow();
  });

  it("attendance: >80% when unknown, or the band the student chose", () => {
    expect(labelOf(FORM1, 5, resolveSurvey(FORM1, prefs(), { ...ctx, attendancePercent: null }).answers)).toBe(">80%");
    expect(labelOf(FORM1, 5, resolveSurvey(FORM1, prefs({ attendance: "41-60%" }), ctx).answers)).toBe("41-60%");
  });

  it("without the 'about you' answers it sends nothing and says why", () => {
    const r = resolveSurvey(FORM1, prefs({ about: null }), ctx);
    expect(r.answers).toEqual({});
    expect(r.unanswerable.map((u) => [u.number, u.reason])).toEqual([[39, "needs_about"], [40, "needs_about"], [42, "needs_about"], [43, "needs_about"], [44, "needs_about"]]);
  });

  it("a required question it doesn't know is never guessed", () => {
    const odd: SurveyQuestion = {
      name: "ctl00$x$rbl", number: 99, group: "New", text: "Which lab did you use most?", kind: "choice", required: true,
      options: [{ value: "1", label: "Lab A" }, { value: "2", label: "Lab B" }], maxLength: null,
    };
    const form = { ...FORM10, questions: [...FORM10.questions, odd] };
    const r = resolveSurvey(form, prefs(), ctx);
    expect(r.unanswerable).toEqual([{ number: 99, text: "Which lab did you use most?", reason: "unknown_question" }]);
    expect(r.answers).toEqual({});
    // ...unless the student answered it themselves.
    const mine = resolveSurvey(form, prefs({ base: { preset: "agree", picks: { [questionKey(form, odd)]: "Lab B" } } }), ctx);
    expect(mine.unanswerable).toEqual([]);
    expect(mine.answers["ctl00$x$rbl"]).toBe("2");
  });
});

describe("survey helpers", () => {
  it("question keys tell apart the many 'Comments' boxes by their section", () => {
    const comments = FORM1.questions.filter((q) => q.text === "Comments").map((q) => questionKey(FORM1, q));
    expect(comments.length).toBeGreaterThan(3);
    expect(new Set(comments).size).toBe(comments.length);
    expect(new Set(FORM1.questions.map((q) => questionKey(FORM1, q))).size).toBe(FORM1.questions.length);
  });

  it("attendance bands and preset answers", () => {
    expect([100, 81, 80, 61, 60, 41, 40, 21, 20, 0].map(attendanceBand)).toEqual([">80%", ">80%", "61-80%", "61-80%", "41-60%", "41-60%", "21-40%", "21-40%", "<21%", "<21%"]);
    expect(presetAnswer("agree", "x")).toBe("Agree");
  });

  it("shows the course name from the list label", () => {
    const label = "On-Campus Data Structures & Algorithm Lab BS (AI)-3 (A) Morning";
    expect(surveyCourseName(label, ["Data Structures & Algorithm", "Data Structures & Algorithm Lab"])).toBe("Data Structures & Algorithm Lab");
    expect(surveyCourseName(label, [])).toBe("Data Structures & Algorithm Lab BS (AI)-3 (A) Morning");
  });

  it("describes the survey alerts", () => {
    expect(describeEvent({ kind: "surveys_filled", payload: { filled: 17, remaining: 0 } }, opts)).toMatchObject({ label: "Teacher surveys done", headline: "17 surveys filled with your answers", tone: "good" });
    expect(describeEvent({ kind: "surveys_filled", payload: { filled: 8, remaining: 9 } }, opts)).toMatchObject({ headline: "8 surveys filled, 9 to go" });
    expect(describeEvent({ kind: "survey_needs_you", payload: { reason: "needs_about" } }, opts).detail).toMatch(/About you/);
    expect(describeEvent({ kind: "survey_lock", payload: {} }, opts).detail).toMatch(/fill them for you/);
  });
});

describe("community service", () => {
  const act = (organization: string, hours: number, completedOn = "2026-12-03", semester = "Fall-2026"): CommunityActivity => ({ semester, organization, jobTitle: null, completedOn, hours });
  const before = [act("Tree plantation drive", 3, "2025-10-14", "Fall-2025")];

  it("the first read is a silent baseline", () => {
    expect(diffCommunity(null, before, 3)).toEqual([]);
  });

  it("alerts for newly credited hours, with the new total", () => {
    const [e, ...rest] = diffCommunity(before, [...before, act("Food packing drive", 4)], 7);
    expect(rest).toEqual([]);
    expect(e).toEqual({ kind: "community_hours", payload: { semester: "Fall-2026", organization: "Food packing drive", hours: 4, previousHours: null, totalHours: 7 } });
    expect(describeEvent(e!, opts)).toMatchObject({ label: "Community service credited", headline: "4 h for Food packing drive", detail: "Fall-2026. Total: 7 h.", tone: "good" });
  });

  it("alerts when an activity's hours change; silent when nothing changed or a row disappears", () => {
    const [e] = diffCommunity(before, [act("Tree plantation drive", 5, "2025-10-14", "Fall-2025")], 5);
    expect(describeEvent(e!, opts)).toMatchObject({ label: "Community service hours updated", detail: "Was 3 h. Total: 5 h." });
    expect(diffCommunity(before, before, 3)).toEqual([]);
    expect(diffCommunity(before, [], 0)).toEqual([]);
  });

  it("an activity is the same activity whatever the spacing or case of its name", () => {
    expect(activityKey(act("Tree  plantation Drive", 3))).toBe(activityKey(act("tree plantation drive", 3)));
  });
});

describe("questionRole", () => {
  it("sorts every question of both live forms the way resolveSurvey answers them", () => {
    const count = (form: CmsSurveyForm) =>
      form.questions.reduce<Record<string, number>>((n, q) => ({ ...n, [questionRole(q)]: (n[questionRole(q)] ?? 0) + 1 }), {});
    expect(count(FORM10)).toEqual({ likert: 18, text: 2 });
    const form1 = count(FORM1);
    expect(form1).toMatchObject({ attendance: 1, about: 5 });
    expect(form1.other ?? 0).toBe(0);
  });
});
