export { BahriaPortalClient } from "./client.js";
export { CAMPUS, CMS_LOGIN_URL, type PortalClientOptions } from "./config.js";
export { PortalError, isPortalError, type PortalErrorCode } from "./errors.js";
export type { CmsCredentials } from "./cms/login.js";
export type { CmsAttendanceRow, CmsResultRow } from "./cms/parsers.js";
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
