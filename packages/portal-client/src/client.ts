import { load } from "cheerio";
import type { Dispatcher } from "undici";
import { CMS_ORIGIN, CMS_PATHS, LMS_ORIGIN, LMS_PATHS, type PortalClientOptions } from "./config.js";
import { parseCommunityServices, type CmsCommunityServices } from "./cms/community.js";
import { isCmsLoginPage, isSurveyPage, loginToCms, type CmsCredentials, type CmsSignIn } from "./cms/login.js";
import { parseAttendance, parseResultSemesters, type CmsAttendanceRow, type CmsResultRow, type CmsResultSemester } from "./cms/parsers.js";
import { parseExamSeating, type CmsExamSeating } from "./cms/seating.js";
import {
  buildSurveySubmission,
  parseSurveyForm,
  parseSurveyList,
  surveyKey,
  type CmsSurveyForm,
  type CmsSurveyListItem,
  type SurveyAnswers,
} from "./cms/surveys.js";
import { parseTimetable, type CmsTimetable } from "./cms/timetable.js";
import { PortalError } from "./errors.js";
import { decodeLmsId } from "./parse/ids.js";
import { PortalSession, redactUrl, type PageResponse } from "./http/session.js";
import { cleanText } from "./parse/table.js";
import {
  isLmsId,
  parseAnnouncements,
  parseAssignments,
  parseLectureNotes,
  parsePageContext,
  parseQuizzes,
  type LmsAnnouncement,
  type LmsAssignment,
  type LmsLectureNote,
  type LmsPageContext,
  type LmsQuiz,
} from "./lms/parsers.js";

type LmsContentPage = keyof Pick<typeof LMS_PATHS, "assignments" | "quizzes" | "announcements" | "lectureNotes">;

/**
 * Read-only client for one student account.
 *
 *   const client = new BahriaPortalClient();
 *   await client.signIn({ enrollment, password });
 *   await client.openLms();
 *   const { semesters, courses } = await client.getLmsContext();
 *   const items = await client.getAssignments(semesters[0].encodedId, courses[0].encodedId);
 *
 * This client submits nothing but the sign-in form, plus a teacher survey when `submitSurvey` is
 * called (only for students who chose "Fill them for me").
 */
export class BahriaPortalClient {
  private readonly session: PortalSession;
  private signedIn = false;
  private lmsOpen = false;

  constructor(options: PortalClientOptions = {}, dispatcher?: Dispatcher) {
    this.session = new PortalSession(options, dispatcher);
  }

  /** Signs in. `surveysPending` means the LMS is blocked by teacher surveys (the CMS still works). */
  async signIn(creds: CmsCredentials): Promise<CmsSignIn> {
    const result = await loginToCms(this.session, creds);
    this.signedIn = true;
    this.lmsOpen = false;
    return result;
  }

  /** Uses the CMS "Go To LMS" link to start an LMS session. */
  async openLms(): Promise<void> {
    this.requireSignedIn();
    const res = await this.session.get(`${CMS_ORIGIN}${CMS_PATHS.goToLms}`);
    const final = new URL(res.url);

    if (final.origin === LMS_ORIGIN && final.pathname.toLowerCase().startsWith("/student/")) {
      this.lmsOpen = true;
      return;
    }
    if (final.origin === CMS_ORIGIN && isCmsLoginPage(res)) {
      this.signedIn = false;
      throw new PortalError("SESSION_EXPIRED", "CMS session expired before opening the LMS");
    }
    if (isSurveyPage(res)) {
      throw new PortalError("SURVEY_LOCK", "Teacher surveys must be filled before the LMS opens");
    }
    throw new PortalError("LMS_HANDOFF_FAILED", "Go To LMS did not land on the LMS", {
      finalUrl: redactUrl(res.url),
      hops: res.chain.length,
    });
  }

  async getLmsContext(): Promise<LmsPageContext> {
    const res = await this.lmsGet(`${LMS_ORIGIN}${LMS_PATHS.assignments}`);
    return parsePageContext(res.body);
  }

  getAssignments(semester: string, course: string): Promise<LmsAssignment[]> {
    return this.lmsContent("assignments", semester, course).then((r) => parseAssignments(r.body));
  }

  getLectureNotes(semester: string, course: string): Promise<LmsLectureNote[]> {
    return this.lmsContent("lectureNotes", semester, course).then((r) => parseLectureNotes(r.body));
  }

  getQuizzes(semester: string, course: string): Promise<LmsQuiz[]> {
    return this.lmsContent("quizzes", semester, course).then((r) => parseQuizzes(r.body));
  }

  getAnnouncements(semester: string, course: string): Promise<LmsAnnouncement[]> {
    return this.lmsContent("announcements", semester, course).then((r) => parseAnnouncements(r.body));
  }

  async getAttendance(): Promise<CmsAttendanceRow[]> {
    const res = await this.cmsGet(CMS_PATHS.attendance);
    return parseAttendance(res.body);
  }

  /** This semester's class times, from the CMS "Time Table" page. */
  async getTimetable(): Promise<CmsTimetable> {
    const res = await this.cmsGet(CMS_PATHS.timetable);
    return parseTimetable(res.body);
  }

  async getResults(): Promise<CmsResultRow[]> {
    return (await this.getResultSemesters()).flatMap((s) => s.courses);
  }

  /** The results page by semester: each semester's courses, GPA and CGPA. */
  async getResultSemesters(): Promise<CmsResultSemester[]> {
    const res = await this.cmsGet(CMS_PATHS.results);
    return parseResultSemesters(res.body);
  }

  /** The student's exam seating plan, or `{ state: "none" }` while none is published. */
  async getExamSeating(): Promise<CmsExamSeating> {
    const res = await this.cmsGet(CMS_PATHS.examSeating);
    return parseExamSeating(res);
  }

  /** Credited community service activities and the total hours (Exams → Community Services). */
  async getCommunityServices(): Promise<CmsCommunityServices> {
    const res = await this.cmsGet(CMS_PATHS.communityServices);
    return parseCommunityServices(res.body);
  }

  /** Every teacher survey on the QA Surveys list; pending ones have an `evaluateUrl`. */
  async getSurveys(): Promise<CmsSurveyListItem[]> {
    return parseSurveyList((await this.surveyGet(`${CMS_ORIGIN}${CMS_PATHS.surveys}`)).body);
  }

  /** Opens one survey's form (a plain GET: nothing is answered or sent). */
  async openSurvey(item: CmsSurveyListItem): Promise<CmsSurveyForm> {
    if (!item.evaluateUrl) throw new PortalError("LAYOUT_CHANGED", "This survey has no Evaluate link", { page: "cms-surveys" });
    return parseSurveyForm(await this.surveyGet(item.evaluateUrl));
  }

  /**
   * Submits one survey, exactly as a browser would, and confirms it was taken. Seen live (23 Dec
   * 2026): the CMS redirects to the list with "Success! Survey has been submitted." and the survey
   * is gone from the list. Never retried here: when not confirmed this throws SURVEY_NOT_ACCEPTED,
   * and the caller decides, after reading the list again later, whether it is still pending.
   */
  async submitSurvey(item: CmsSurveyListItem, form: CmsSurveyForm, answers: SurveyAnswers): Promise<{ remaining: number }> {
    this.requireSignedIn();
    const fields = buildSurveySubmission(form, answers);
    const res = await this.session.postForm(form.action, fields, form.action);
    if (isCmsLoginPage(res)) {
      this.signedIn = false;
      throw new PortalError("SESSION_EXPIRED", "CMS session expired while sending a survey");
    }
    const onList = new URL(res.url).pathname.toLowerCase() === CMS_PATHS.surveys.toLowerCase();
    const banner = cleanText(load(res.body)(".alert-success, .alert").first().text());
    const after = onList ? parseSurveyList(res.body) : await this.getSurveys();
    const key = surveyKey(item);
    const stillPending = after.some((s) => surveyKey(s) === key && s.evaluateUrl !== null);
    if (stillPending || (onList && !/survey has been submitted/i.test(banner))) {
      throw new PortalError("SURVEY_NOT_ACCEPTED", "The CMS did not confirm the survey", {
        landedOn: new URL(res.url).pathname,
        status: res.status,
        stillPending,
        portalMessage: banner.slice(0, 200) || null,
      });
    }
    return { remaining: after.filter((s) => s.evaluateUrl !== null).length };
  }

  // ---------- internals ----------

  private requireSignedIn() {
    if (!this.signedIn) throw new PortalError("SESSION_EXPIRED", "Not signed in");
  }

  private async cmsGet(path: string): Promise<PageResponse> {
    this.requireSignedIn();
    const res = await this.session.get(`${CMS_ORIGIN}${path}`);
    if (isCmsLoginPage(res)) {
      this.signedIn = false;
      throw new PortalError("SESSION_EXPIRED", "CMS session expired", { path });
    }
    if (isSurveyPage(res)) throw new PortalError("SURVEY_LOCK", "Teacher surveys are blocking the CMS", { path });
    return res;
  }

  /** Survey pages are on the CMS, but being "sent to the surveys" is expected there. */
  private async surveyGet(url: string): Promise<PageResponse> {
    this.requireSignedIn();
    const res = await this.session.get(url);
    if (isCmsLoginPage(res)) {
      this.signedIn = false;
      throw new PortalError("SESSION_EXPIRED", "CMS session expired", { page: "cms-surveys" });
    }
    if (!/\/sys\/student\/qualityassurance\//i.test(new URL(res.url).pathname)) {
      throw new PortalError("LAYOUT_CHANGED", "The surveys page sent us elsewhere", { page: "cms-surveys", landedOn: new URL(res.url).pathname });
    }
    return res;
  }

  private async lmsGet(url: string): Promise<PageResponse> {
    if (!this.lmsOpen) throw new PortalError("SESSION_EXPIRED", "LMS is not open; call openLms() first");
    const res = await this.session.get(url);
    if (new URL(res.url).origin !== LMS_ORIGIN) {
      this.lmsOpen = false;
      throw new PortalError("SESSION_EXPIRED", "LMS session expired", { finalUrl: redactUrl(res.url) });
    }
    return res;
  }

  private async lmsContent(page: LmsContentPage, semester: string, course: string): Promise<PageResponse> {
    // The ids come straight from the LMS dropdowns and are already URL-safe (base64, or base64url tokens).
    if (!isLmsId(semester) || !isLmsId(course)) {
      throw new PortalError("LAYOUT_CHANGED", "Unexpected semester or course id format");
    }
    const res = await this.lmsGet(`${LMS_ORIGIN}${LMS_PATHS[page]}?s=${semester}&oc=${course}`);

    // Guard: if the LMS ignored our course id it shows a "select a course" placeholder, which would
    // look exactly like "this course has no items". Make sure the page is really for a course, and
    // for ours where that can be told: old base64 ids compare as numbers; the opaque tokens used
    // since 17 Nov 2026 are re-issued on every page, so for those a selected course is the check.
    const selected = parsePageContext(res.body).courses.find((c) => c.selected);
    const wanted = decodeLmsId(course);
    if (!selected || (wanted !== null && selected.offeredCourseId !== null && selected.offeredCourseId !== wanted)) {
      throw new PortalError("LAYOUT_CHANGED", "The LMS did not open the requested course", { page });
    }
    return res;
  }
}
