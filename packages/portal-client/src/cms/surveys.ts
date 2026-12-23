import { load, type CheerioAPI } from "cheerio";
import { CMS_ORIGIN } from "../config.js";
import { PortalError } from "../errors.js";
import type { PageResponse } from "../http/session.js";
import { cell, cleanText, readTable } from "../parse/table.js";

/*
 * The CMS quality-assurance surveys ("QA Surveys", verified live on 23 Dec 2026).
 *
 * While any survey is pending, signing in lands on the list instead of the dashboard and the LMS
 * refuses to open ("Complete/evaluate the surveys first"). Other CMS pages still work.
 *
 * - List: /Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx, one row per survey, each with an
 *   "Evaluate" link to SurveyStudentCourseWise.aspx?v=<opaque token>. Two forms per course were seen:
 *   "Student Course Evaluation Questionnaire (Survey Form-1)" and "Teacher Evaluation Form (Survey Form-10)".
 * - Form: an ASP.NET page. Each question is a radio list (`...$rbl`) or a text box (`...$tb`) with a
 *   numbered label; required ones carry a `ValidateRequiredField` validator, including the
 *   "Demographic Information (Optional)" group. Submit is a postback of `...$btnSubmit`.
 *
 * Reading these pages is harmless. Submitting is done only for students who opted in (see apps/worker).
 */

export const SURVEY_LIST_PATH = "/Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx";
const FORM_DIR = `${CMS_ORIGIN}/Sys/Student/QualityAssurance/`;

const LIST_HEADERS = ["#", "Semester", "Name", "Course Title", "Teacher", "Status", "Action"] as const;

export interface CmsSurveyListItem {
  semester: string;
  /** e.g. "Teacher Evaluation Form (Survey Form-10)". */
  formName: string;
  /** 10 for "(Survey Form-10)"; null when the name has no number. */
  formNumber: number | null;
  /** As the list shows it, e.g. "On-Campus Data Structures & Algorithm BS (AI)-3 (A) Morning". */
  courseLabel: string;
  status: string;
  /** Absolute URL of the "Evaluate" link, or null once the survey is done. The token in it is opaque. */
  evaluateUrl: string | null;
}

export interface SurveyOption {
  value: string;
  label: string;
}

export interface SurveyQuestion {
  /** The form field name; answers are keyed by it. */
  name: string;
  /** The number the form shows, e.g. 12 for "12. Classrooms were satisfactory". */
  number: number;
  /** The panel it sits in, e.g. "Learning Resources". */
  group: string;
  /** The question without its number. */
  text: string;
  kind: "choice" | "text";
  required: boolean;
  /** For choice questions, in the order shown. */
  options: SurveyOption[];
  maxLength: number | null;
}

export interface CmsSurveyForm {
  /** e.g. "Teacher Evaluation Form (Survey Form-10)". */
  formName: string;
  formNumber: number | null;
  /** The course as the form names it, e.g. "Data Structures & Algorithm" (matches the attendance page). */
  courseTitle: string;
  semester: string;
  questions: SurveyQuestion[];
  /** Where the form posts to, and every hidden ASP.NET field it carries. Never log these. */
  action: string;
  hidden: Record<string, string>;
  submitTarget: string;
}

/** Answers keyed by question name: an option value for a choice, the text for a text box. */
export type SurveyAnswers = Record<string, string>;

const formNumberOf = (name: string) => {
  const m = /Survey Form-(\d+)/i.exec(name);
  return m ? Number(m[1]) : null;
};

export function parseSurveyList(html: string): CmsSurveyListItem[] {
  const $ = load(html);
  const table = $("table")
    .filter((_, t) => /Course Title/i.test($(t).find("th").text()) && /Teacher/i.test($(t).find("th").text()))
    .first();
  const { rows } = readTable($, table, LIST_HEADERS, "cms-surveys");
  return rows.map((row) => {
    const href = cell($, row, 6).find("a[href]").attr("href");
    const formName = cleanText(cell($, row, 2).text());
    return {
      semester: cleanText(cell($, row, 1).text()),
      formName,
      formNumber: formNumberOf(formName),
      courseLabel: cleanText(cell($, row, 3).text()),
      status: cleanText(cell($, row, 5).text()),
      evaluateUrl: href && /SurveyStudentCourseWise\.aspx/i.test(href) ? new URL(href, FORM_DIR).href : null,
    };
  });
}

function readQuestions($: CheerioAPI): SurveyQuestion[] {
  const questions: SurveyQuestion[] = [];
  $(".panel").each((_, panel) => {
    const group = cleanText($(panel).find(".panel-title").first().text());
    $(panel)
      .find(".list-group-item")
      .each((_, item) => {
        const label = cleanText($(item).find("label.control-label").first().text());
        const radios = $(item).find("input[type=radio]");
        const box = $(item).find("textarea, input[type=text]").first();
        const name = radios.length ? radios.first().attr("name") : box.attr("name");
        if (!name || !name.includes("surveyUserControl")) return;

        const m = /^(\d+)\.\s*(.*)$/.exec(label);
        if (!m) throw new PortalError("LAYOUT_CHANGED", "A survey question has no number", { page: "cms-survey-form" });
        const options = radios.toArray().map((r) => ({
          value: $(r).attr("value") ?? "",
          label: cleanText($(`label[for="${$(r).attr("id")}"]`).text()),
        }));
        if (options.some((o) => !o.value || !o.label)) {
          throw new PortalError("LAYOUT_CHANGED", "A survey option has no value or label", { page: "cms-survey-form" });
        }
        const validator = $(item).find("[data-val-controltovalidate]");
        const maxLength = Number(box.attr("maxlength"));
        questions.push({
          name,
          number: Number(m[1]),
          group,
          text: m[2]!,
          kind: radios.length ? "choice" : "text",
          required: validator.toArray().some((v) => /Required/i.test($(v).attr("data-val-clientvalidationfunction") ?? "")),
          options,
          maxLength: Number.isFinite(maxLength) && maxLength > 0 ? maxLength : null,
        });
      });
  });
  return questions;
}

export function parseSurveyForm(res: Pick<PageResponse, "url" | "body">): CmsSurveyForm {
  const $ = load(res.body);
  const form = $("form").first();
  const formName = cleanText($("#BodyPH_surveyUserControl_lbName").text()).replace(/^Survey:\s*/i, "");
  const submit = $("#BodyPH_surveyUserControl_btnSubmit");
  const target = /WebForm_PostBackOptions\(\s*"([^"]+btnSubmit)"/.exec(submit.attr("href") ?? "")?.[1];
  if (!form.length || !formName || !target) {
    throw new PortalError("LAYOUT_CHANGED", "This is not the survey form we know", { page: "cms-survey-form" });
  }

  const hidden: Record<string, string> = {};
  form.find("input[type=hidden]").each((_, el) => {
    const name = $(el).attr("name");
    if (name) hidden[name] = $(el).attr("value") ?? "";
  });
  for (const required of ["__VIEWSTATE", "__EVENTVALIDATION"]) {
    if (!(required in hidden)) throw new PortalError("LAYOUT_CHANGED", `The survey form is missing ${required}`, { page: "cms-survey-form" });
  }

  const questions = readQuestions($);
  if (questions.length === 0) throw new PortalError("LAYOUT_CHANGED", "The survey form has no questions", { page: "cms-survey-form" });
  const names = new Set(questions.map((q) => q.name));
  if (names.size !== questions.length) throw new PortalError("LAYOUT_CHANGED", "Two survey questions share a field", { page: "cms-survey-form" });

  const action = new URL(form.attr("action") ?? "", res.url).href;
  return {
    formName,
    formNumber: formNumberOf(formName),
    courseTitle: cleanText($("#BodyPH_lblTitle").text()),
    semester: cleanText($("#BodyPH_lblSemester").text()),
    questions,
    action,
    hidden,
    submitTarget: target,
  };
}

/**
 * The exact fields a browser posts when the student presses Submit. Refuses anything a browser
 * couldn't send: an unknown question, an option the question doesn't have, an unanswered required
 * question, or text over the box's limit.
 */
export function buildSurveySubmission(form: CmsSurveyForm, answers: SurveyAnswers): Record<string, string> {
  const byName = new Map(form.questions.map((q) => [q.name, q]));
  for (const name of Object.keys(answers)) {
    if (!byName.has(name)) throw new PortalError("SURVEY_ANSWERS_INVALID", "An answer for a question the form doesn't have", { question: name });
  }

  const fields: Record<string, string> = { ...form.hidden, __EVENTTARGET: form.submitTarget, __EVENTARGUMENT: "", "ctl00$hfJsEnabled": "1" };
  for (const q of form.questions) {
    const answer = answers[q.name];
    if (q.kind === "choice") {
      if (answer === undefined || answer === "") {
        if (q.required) throw new PortalError("SURVEY_ANSWERS_INVALID", "A required question has no answer", { number: q.number });
        continue; // an unpicked radio list isn't posted at all
      }
      if (!q.options.some((o) => o.value === answer)) {
        throw new PortalError("SURVEY_ANSWERS_INVALID", "An answer that isn't one of the question's options", { number: q.number });
      }
      fields[q.name] = answer;
    } else {
      const text = (answer ?? "").trim();
      if (q.required && !text) throw new PortalError("SURVEY_ANSWERS_INVALID", "A required question has no answer", { number: q.number });
      if (q.maxLength !== null && text.length > q.maxLength) {
        throw new PortalError("SURVEY_ANSWERS_INVALID", "A text answer is too long", { number: q.number });
      }
      fields[q.name] = text; // text boxes are always posted, empty or not
    }
  }
  return fields;
}

/** Identifies a survey across page loads (the Evaluate tokens change every time). */
export const surveyKey = (s: Pick<CmsSurveyListItem, "semester" | "formName" | "courseLabel">) => `${s.semester}|${s.formName}|${s.courseLabel}`;
