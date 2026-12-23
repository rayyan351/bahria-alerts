import { load } from "cheerio";
import { CAMPUS, CMS_ORIGIN, CMS_PATHS } from "../config.js";
import { PortalError } from "../errors.js";
import type { PageResponse, PortalSession } from "../http/session.js";
import { cleanText } from "../parse/table.js";

export interface CmsCredentials {
  enrollment: string;
  password: string;
  /** Campus dropdown value. Karachi = "2". */
  campusId?: string;
}

const FIELD = {
  enrollment: "ctl00$BodyPH$tbEnrollment",
  password: "ctl00$BodyPH$tbPassword",
  campus: "ctl00$BodyPH$ddlInstituteID",
  role: "ctl00$BodyPH$ddlSubUserType",
  jsEnabled: "ctl00$hfJsEnabled",
  loginButton: "ctl00$BodyPH$btnLogin",
} as const;

/** True when a response is the CMS login page, i.e. we are not (or no longer) signed in. */
export function isCmsLoginPage(res: Pick<PageResponse, "url">): boolean {
  return new URL(res.url).pathname.toLowerCase().startsWith("/logins/");
}

/**
 * True when the CMS sent us to the teacher surveys instead of where we asked to go.
 * Verified live on 23 Dec 2026: /Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx.
 */
export function isSurveyPage(res: Pick<PageResponse, "url">): boolean {
  return /qualityassurance|survey/i.test(new URL(res.url).pathname);
}

export interface CmsSignIn {
  /**
   * True when the CMS landed us on the teacher surveys. The sign-in still worked: other CMS pages
   * open as usual, only the LMS is blocked until the surveys are done (seen live, 23 Dec 2026).
   */
  surveysPending: boolean;
}

/** Collects every hidden ASP.NET field (__VIEWSTATE, __EVENTVALIDATION, ...) from the login form. */
export function extractHiddenFields(html: string): Record<string, string> {
  const $ = load(html);
  const form = $("form").first();
  if (form.length === 0 || form.find(`[name="${FIELD.enrollment}"]`).length === 0) {
    throw new PortalError("LAYOUT_CHANGED", "CMS login form not found", { page: "cms-login" });
  }
  const fields: Record<string, string> = {};
  form.find('input[type="hidden"]').each((_, el) => {
    const name = $(el).attr("name");
    if (name) fields[name] = $(el).attr("value") ?? "";
  });
  for (const required of ["__VIEWSTATE", "__EVENTVALIDATION"]) {
    if (!(required in fields)) {
      throw new PortalError("LAYOUT_CHANGED", `CMS login form is missing ${required}`, { page: "cms-login" });
    }
  }
  return fields;
}

/** Reads the error banner the CMS shows after a failed sign-in, if any. Never echoes submitted values. */
export function extractLoginError(html: string): string | null {
  // Seen live: <div class="alert alert-danger alert-dismissible"><button class="close">×</button><strong>Error!</strong> Invalid credentials provided.</div>
  const $ = load(html);
  const alert = $(".alert-danger, .alert").first().clone();
  alert.find("button, .close").remove();
  const text = cleanText(alert.text());
  return text || null;
}

/**
 * Signs in to the CMS. On success the session holds the CMS cookie.
 * Throws LOGIN_FAILED (do not retry automatically: repeated failures can lock the account),
 * PORTAL_UNAVAILABLE or LAYOUT_CHANGED. Landing on the teacher surveys is a successful sign-in.
 */
export async function loginToCms(session: PortalSession, creds: CmsCredentials): Promise<CmsSignIn> {
  const loginUrl = `${CMS_ORIGIN}${CMS_PATHS.login}`;
  const page = await session.get(loginUrl);
  const hidden = extractHiddenFields(page.body);

  const res = await session.postForm(
    page.url,
    {
      ...hidden,
      __EVENTTARGET: FIELD.loginButton,
      __EVENTARGUMENT: "",
      [FIELD.enrollment]: creds.enrollment.trim().toUpperCase(),
      [FIELD.password]: creds.password,
      [FIELD.campus]: creds.campusId ?? CAMPUS.KARACHI,
      [FIELD.role]: "None",
      [FIELD.jsEnabled]: "1",
    },
    page.url,
  );

  if (isCmsLoginPage(res)) {
    throw new PortalError("LOGIN_FAILED", "The CMS rejected the sign-in", {
      portalMessage: extractLoginError(res.body),
    });
  }
  return { surveysPending: isSurveyPage(res) };
}
