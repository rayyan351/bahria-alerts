export { BahriaPortalClient } from "./client.js";
export { CAMPUS, CMS_LOGIN_URL, type PortalClientOptions } from "./config.js";
export { PortalError, isPortalError, type PortalErrorCode } from "./errors.js";
export type { CmsCredentials, CmsSignIn } from "./cms/login.js";
export { COMMUNITY_HEADERS, parseCommunityServices, type CmsCommunityService, type CmsCommunityServices } from "./cms/community.js";
export {
  buildSurveySubmission,
  parseSurveyForm,
  parseSurveyList,
  surveyKey,
  type CmsSurveyForm,
  type CmsSurveyListItem,
  type SurveyAnswers,
  type SurveyOption,
  type SurveyQuestion,
} from "./cms/surveys.js";
export type { CmsAttendanceRow, CmsResultRow, CmsResultSemester } from "./cms/parsers.js";
export { SEATING_LIMITS, type CmsExamSeating, type SeatingTable } from "./cms/seating.js";
export { parseTimetable, type CmsTimetable, type CmsTimetableClass } from "./cms/timetable.js";
export type {
  LmsAnnouncement,
  LmsAssignment,
  LmsCourse,
  LmsLectureNote,
  LmsPageContext,
  LmsQuiz,
} from "./lms/parsers.js";
export { parsePortalDate, type PortalDate } from "./parse/dates.js";
export type { Semester, Term } from "./parse/ids.js";
export { redactUrl } from "./http/session.js";
