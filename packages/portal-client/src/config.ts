export const CMS_ORIGIN = "https://cms.bahria.edu.pk";
export const LMS_ORIGIN = "https://lms.bahria.edu.pk";

export const CMS_PATHS = {
  login: "/Logins/Student/Login.aspx",
  dashboard: "/Sys/Student/Dashboard.aspx",
  attendance: "/Sys/Student/ClassAttendance/StudentWiseAttendance.aspx",
  results: "/Sys/Student/Exams/ExamResult.aspx",
  goToLms: "/Sys/Common/GoToLMS.aspx",
} as const;

export const LMS_PATHS = {
  dashboard: "/Student/Dashboard.php",
  assignments: "/Student/Assignments.php",
  quizzes: "/Student/Quizzes.php",
  announcements: "/Student/Announcements.php",
  lectureNotes: "/Student/LectureNotes.php",
} as const;

/** Values of the campus dropdown on the CMS login page. */
export const CAMPUS = {
  KARACHI: "2",
  LAHORE: "3",
  ISLAMABAD_E8: "1",
  ISLAMABAD_H11: "9",
} as const;

/** The portals run in Pakistan Standard Time (UTC+5, no daylight saving). */
export const PORTAL_UTC_OFFSET = "+05:00";

export interface PortalClientOptions {
  /** Abort a single request after this many ms. */
  timeoutMs?: number;
  /** Minimum gap between two requests, to stay polite to the portal. */
  minDelayMs?: number;
  /** How many times to retry a request that failed with a network error or 5xx. */
  retries?: number;
  /** First retry waits this long; each further retry doubles it. */
  retryBaseDelayMs?: number;
  userAgent?: string;
}

export const DEFAULT_OPTIONS: Required<PortalClientOptions> = {
  timeoutMs: 20_000,
  minDelayMs: 1_200,
  retries: 2,
  retryBaseDelayMs: 2_000,
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
};

/** An LMS page the app links students to. Opens straight away when their browser still has an LMS session. */
export type LmsCoursePage = "assignments" | "quizzes" | "lectureNotes";

/**
 * A course's page on the LMS, e.g. its assignments. Both ids are class-wide (the same for everyone in
 * the section), so the link holds nothing personal. Without an LMS session the LMS sends the browser
 * to the CMS home page (checked 16 Nov 2026), so this is a shortcut, not a sign-in.
 */
export function lmsCourseUrl(page: LmsCoursePage, semesterEncodedId: string, courseEncodedId: string): string {
  const q = new URLSearchParams({ s: semesterEncodedId, oc: courseEncodedId });
  return `${LMS_ORIGIN}${LMS_PATHS[page]}?${q.toString()}`;
}

/** The CMS sign-in page, where students start when the LMS has signed them out. */
export const CMS_LOGIN_URL = `${CMS_ORIGIN}${CMS_PATHS.login}`;
