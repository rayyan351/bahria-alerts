/**
 * Every failure the portal client can raise. Callers branch on `code`, never on message text.
 */
export type PortalErrorCode =
  | "LOGIN_FAILED" // credentials rejected; do not retry automatically
  | "SESSION_EXPIRED" // we were redirected to a login page mid-session
  | "PORTAL_UNAVAILABLE" // network error, timeout or 5xx
  | "LMS_HANDOFF_FAILED" // GoToLMS did not land on the LMS
  | "SURVEY_LOCK" // mandatory teacher surveys block the LMS
  | "LAYOUT_CHANGED" // page structure is not what the parser expects
  | "SURVEY_ANSWERS_INVALID" // survey answers a browser couldn't send (unknown question, missing required answer...)
  | "SURVEY_NOT_ACCEPTED" // a submitted survey is still pending afterwards
  | "TOO_MANY_REDIRECTS";

export class PortalError extends Error {
  readonly code: PortalErrorCode;
  /** Safe-to-log context. Never put credentials or session tokens in here. */
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: PortalErrorCode, message: string, details: Record<string, unknown> = {}, options?: ErrorOptions) {
    super(message, options);
    this.name = "PortalError";
    this.code = code;
    this.details = details;
  }

  /** Errors worth retrying later in the same cycle (transient). */
  get isRetryable(): boolean {
    return this.code === "PORTAL_UNAVAILABLE" || this.code === "SESSION_EXPIRED";
  }
}

export const isPortalError = (err: unknown, code?: PortalErrorCode): err is PortalError =>
  err instanceof PortalError && (code === undefined || err.code === code);
