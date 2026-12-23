import { describe, expect, it } from "vitest";
import { parseCommunityServices } from "../../src/cms/community.js";
import { buildSurveySubmission, parseSurveyForm, parseSurveyList, surveyKey, type CmsSurveyForm } from "../../src/cms/surveys.js";
import { isPortalError } from "../../src/errors.js";
import { readFixture } from "../helpers.js";

const FORM_URL = "https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v=x";
const form = (file: string) => parseSurveyForm({ url: FORM_URL, body: readFixture(`cms/${file}`) });
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return isPortalError(err) ? err.code : String(err);
  }
  return null;
};

/** Answers every choice question with the option labelled `label` (or the first option). */
const answerAll = (f: CmsSurveyForm, label = "Agree") =>
  Object.fromEntries(f.questions.filter((q) => q.kind === "choice").map((q) => [q.name, (q.options.find((o) => o.label === label) ?? q.options[0]!).value]));

describe("QA survey list (scrubbed live capture, 23 Dec 2026)", () => {
  const list = parseSurveyList(readFixture("cms/survey-list.html"));

  it("reads each survey: semester, form, course and its Evaluate link", () => {
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({
      semester: "Fall-2026",
      formName: "Student Course Evaluation Questionnaire (Survey Form-1)",
      formNumber: 1,
      courseLabel: "On-Campus Programming for Artificial Intelligence Lab BS (XX)-1 (A) Morning",
    });
    expect(list[0]!.evaluateUrl).toMatch(/^https:\/\/cms\.bahria\.edu\.pk\/Sys\/Student\/QualityAssurance\/SurveyStudentCourseWise\.aspx\?v=/);
    expect(list.map((s) => s.formNumber)).toEqual([1, 1, 10, 10]);
  });

  it("keeps no teacher names", () => {
    expect(JSON.stringify(list)).not.toMatch(/TEACHER/);
  });

  it("identifies a survey without its (changing) token", () => {
    expect(surveyKey(list[2]!)).toBe("Fall-2026|Teacher Evaluation Form (Survey Form-10)|On-Campus Programming for Artificial Intelligence Lab BS (XX)-1 (A) Morning");
  });

  it("a changed table is LAYOUT_CHANGED", () => {
    expect(code(() => parseSurveyList(readFixture("cms/survey-list.html").replace("<th scope=\"col\">Teacher</th>", "<th scope=\"col\">Teacher</th><th>New</th>")))).toBe("LAYOUT_CHANGED");
  });
});

describe("survey forms (scrubbed live captures)", () => {
  it("Form-10 (teacher evaluation): 18 required agree/disagree questions and 2 optional comments", () => {
    const f = form("survey-form-10.html");
    expect(f).toMatchObject({ formName: "Teacher Evaluation Form (Survey Form-10)", formNumber: 10, courseTitle: "Programming for Artificial Intelligence Lab", semester: "Fall-2026" });
    expect(f.submitTarget).toBe("ctl00$BodyPH$surveyUserControl$btnSubmit");
    expect(f.action).toMatch(/^https:\/\/cms\.bahria\.edu\.pk\/Sys\/Student\/QualityAssurance\/SurveyStudentCourseWise\.aspx\?v=/);
    expect(f.questions).toHaveLength(20);
    const choices = f.questions.filter((q) => q.kind === "choice");
    expect(choices).toHaveLength(18);
    expect(choices.every((q) => q.required)).toBe(true);
    expect(choices[0]).toMatchObject({ number: 1, group: "Instructor", text: "The Instructor is prepared for each class" });
    expect(choices[0]!.options.map((o) => o.label)).toEqual(["Strongly Agree", "Agree", "Uncertain", "Disagree", "Strongly Disagree"]);
    expect(f.questions.filter((q) => q.kind === "text").map((q) => [q.text, q.required, q.maxLength])).toEqual([["Instructor", false, 4096], ["Course", false, 4096]]);
  });

  it("Form-1 (course evaluation): the 'Optional' demographic questions are still required", () => {
    const f = form("survey-form-1.html");
    expect(f.formNumber).toBe(1);
    expect(f.questions).toHaveLength(44);
    expect(f.questions.find((q) => q.number === 5)).toMatchObject({ kind: "choice", required: true });
    expect(f.questions.find((q) => q.number === 5)!.options.map((o) => o.label)).toEqual([">80%", "61-80%", "41-60%", "21-40%", "<21%"]);
    const demographic = f.questions.filter((q) => /Demoraphic/i.test(q.group));
    expect(demographic.map((q) => [q.text, q.kind, q.required])).toEqual([
      ["Full/part time study", "choice", true],
      ["Do you consider yourself to be disabled", "choice", true],
      ["Domicile", "text", false],
      ["Gender", "choice", true],
      ["Age Group (Years)", "choice", true],
      ["Campus", "choice", true],
    ]);
  });

  it("anything but the survey form is LAYOUT_CHANGED", () => {
    expect(code(() => parseSurveyForm({ url: FORM_URL, body: readFixture("cms/survey-list.html") }))).toBe("LAYOUT_CHANGED");
  });
});

describe("buildSurveySubmission", () => {
  const f = form("survey-form-10.html");

  it("posts the hidden fields, the Submit postback, every answer and the empty comment boxes", () => {
    const fields = buildSurveySubmission(f, answerAll(f));
    expect(fields).toMatchObject({
      __VIEWSTATE: "FAKE-VIEWSTATE",
      __EVENTVALIDATION: "FAKE-EVENTVALIDATION",
      __EVENTTARGET: "ctl00$BodyPH$surveyUserControl$btnSubmit",
      __EVENTARGUMENT: "",
      "ctl00$hfJsEnabled": "1",
    });
    const q1 = f.questions[0]!;
    expect(fields[q1.name]).toBe(q1.options[1]!.value); // "Agree"
    for (const q of f.questions.filter((x) => x.kind === "text")) expect(fields[q.name]).toBe("");
  });

  it("refuses a missing required answer, a made-up option, an unknown question and an over-long comment", () => {
    const all = answerAll(f);
    const q1 = f.questions[0]!.name;
    const comment = f.questions.find((q) => q.kind === "text")!.name;
    expect(code(() => buildSurveySubmission(f, { ...all, [q1]: "" }))).toBe("SURVEY_ANSWERS_INVALID");
    expect(code(() => buildSurveySubmission(f, { ...all, [q1]: "999999" }))).toBe("SURVEY_ANSWERS_INVALID");
    expect(code(() => buildSurveySubmission(f, { ...all, "ctl00$Other": "1" }))).toBe("SURVEY_ANSWERS_INVALID");
    expect(code(() => buildSurveySubmission(f, { ...all, [comment]: "x".repeat(4097) }))).toBe("SURVEY_ANSWERS_INVALID");
    expect(buildSurveySubmission(f, { ...all, [comment]: "  Clear explanations.  " })[comment]).toBe("Clear explanations.");
  });
});

describe("community services (scrubbed live capture, 23 Dec 2026)", () => {
  it("reads each credited activity and the total", () => {
    expect(parseCommunityServices(readFixture("cms/community-services.html"))).toEqual({
      activities: [
        { semester: "Fall-2025", organization: "Tree plantation drive at the campus 2025", jobTitle: null, completedOn: "2025-10-14", hours: 3 },
        { semester: "Fall-2026", organization: "Food packing for a local welfare trust 2026", jobTitle: null, completedOn: "2026-12-03", hours: 4 },
      ],
      totalHours: 7,
    });
  });

  it("nothing credited yet: no grid, or one 'no record' row", () => {
    const html = readFixture("cms/community-services.html");
    const noGrid = html.replace(/<table[\s\S]*<\/table>/, "<p>No record found.</p>");
    expect(parseCommunityServices(noGrid)).toEqual({ activities: [], totalHours: 0 });
    const placeholder = html.replace(/<tbody>[\s\S]*<\/tbody>/, '<tbody><tr><td colspan="5">No record found.</td></tr></tbody>').replace(/<tfoot>[\s\S]*<\/tfoot>/, "");
    expect(parseCommunityServices(placeholder)).toEqual({ activities: [], totalHours: 0 });
    // A student with none is sent to the dashboard (live, 23 Dec 2026).
    const dashboard = '<h1 id="pageTitle_h1">Dashboard</h1><div class="alert alert-danger"><button>×</button><strong>Error!</strong> No Record Found.</div>';
    expect(parseCommunityServices(dashboard)).toEqual({ activities: [], totalHours: 0 });
  });

  it("a changed page is LAYOUT_CHANGED", () => {
    expect(code(() => parseCommunityServices("<h1>Dashboard</h1>"))).toBe("LAYOUT_CHANGED");
    expect(code(() => parseCommunityServices(readFixture("cms/community-services.html").replace(">Hours</th>", ">Credits</th>")))).toBe("LAYOUT_CHANGED");
  });
});
