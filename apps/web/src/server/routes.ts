import type { SurveyPrefs } from "@bahria-alerts/core";
import { z } from "zod";
import { deleteMyData, getAccountStatus, setCourseMuted } from "./account.js";
import { listAlerts } from "./alerts.js";
import { getAttendance } from "./attendance.js";
import { getCourse, getCourses } from "./courses.js";
import { getExams } from "./exams.js";
import { getSurveys, prefsInput, previewSurveys, saveInput, saveSurveyPrefs } from "./surveys.js";
import { getToday } from "./today.js";
import { createWidgetKey, removeWidgetKey, requireWidgetKey, revokeOwnWidgetKey, saveWidgetPushToken, widgetToday } from "./widget.js";
import type { WebDeps } from "./deps.js";
import { assertSameOrigin, clientIp, errorResponse, HttpError, json, readJson } from "./http.js";
import { removeDevice, subscribeDevice, subscribeInput, unsubscribeInput } from "./push.js";
import { clearSessionCookie, createSession, destroySession, readSession, requireSession } from "./session.js";
import { signInInput, signInWithCms } from "./sign-in.js";

/*
 * The API, as plain (Request, deps) => Response functions. The files under src/app/api only pass
 * them the real deps, so every route is tested here without starting Next.js.
 */

type Handler = (req: Request, deps: WebDeps, params: Record<string, string>) => Promise<Response>;

/** Turns thrown HttpErrors into JSON errors, checks Origin on writes, and hides unexpected errors. */
export function route(handler: Handler, opts: { write?: boolean } = {}): Handler {
  return async (req, deps, params) => {
    try {
      if (opts.write) assertSameOrigin(req, deps.appOrigin);
      return await handler(req, deps, params);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err);
      deps.log.error("Unexpected error in API route", { path: new URL(req.url).pathname, message: (err as Error).message });
      return errorResponse(new HttpError(500, "UNEXPECTED", "Something went wrong on our side. Please try again."));
    }
  };
}

/** POST /api/session: sign in with the CMS account. */
export const signIn = route(
  async (req, deps) => {
    const input = await readJson(req, signInInput);
    const { userId, isNew } = await signInWithCms(deps, input, clientIp(req));
    // A fresh session either way; any old one from this browser is dropped.
    const old = await readSession(deps, req);
    if (old) await destroySession(deps, old.tokenHash);
    const cookie = await createSession(deps, userId, req.headers.get("user-agent"));
    deps.log.info("Signed in", { isNew });
    return json({ ok: true, isNew }, 200, { "set-cookie": cookie });
  },
  { write: true },
);

/** DELETE /api/session: sign out of this browser. */
export const signOut = route(
  async (req, deps) => {
    const s = await readSession(deps, req);
    if (s) await destroySession(deps, s.tokenHash);
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  },
  { write: true },
);

/** GET /api/me: account status, courses, devices. */
export const me = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await getAccountStatus(deps, s.userId));
});

/** DELETE /api/me: delete my data. Needs the exact confirmation phrase, so a stray request can't. */
export const deleteMe = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    await readJson(req, z.object({ confirm: z.literal("delete my data", { message: 'Type "delete my data" to confirm.' }) }));
    await deleteMyData(deps, s.userId);
    deps.log.info("A user deleted their data");
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  },
  { write: true },
);

/** PATCH /api/courses/:courseId: mute or unmute one course. */
export const updateCourse = route(
  async (req, deps, params) => {
    const s = await requireSession(deps, req);
    const courseId = z.uuid().safeParse(params.courseId);
    if (!courseId.success) throw new HttpError(404, "NOT_ENROLLED", "You're not enrolled in that course.");
    const { muted } = await readJson(req, z.object({ muted: z.boolean() }));
    await setCourseMuted(deps, s.userId, courseId.data, muted);
    return json({ ok: true, muted });
  },
  { write: true },
);

/** GET /api/courses: the student's courses, with open assignments and what's new. */
export const listCourses = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json({ courses: await getCourses(deps, s.userId) });
});

/** GET /api/courses/:courseId: one of the student's courses: assignments, lecture notes, quizzes. */
export const course = route(async (req, deps, params) => {
  const s = await requireSession(deps, req);
  const courseId = z.uuid().safeParse(params.courseId);
  if (!courseId.success) throw new HttpError(404, "NO_COURSE", "That course isn't one of yours.");
  return json(await getCourse(deps, s.userId, courseId.data));
});

/** POST /api/push: turn on alerts on this device. */
export const subscribe = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    if (!deps.vapidPublicKey) throw new HttpError(503, "PUSH_OFF", "Notifications aren't set up yet.");
    await subscribeDevice(deps, s.userId, await readJson(req, subscribeInput));
    return json({ ok: true });
  },
  { write: true },
);

/** DELETE /api/push: turn off alerts on this device (by endpoint) or on one listed in settings (by id). */
export const unsubscribe = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    const body = await readJson(req, z.union([unsubscribeInput, z.object({ id: z.uuid() })]));
    await removeDevice(deps, s.userId, body);
    return json({ ok: true });
  },
  { write: true },
);

/** GET /api/alerts?cursor=...: the alerts page, 30 at a time. */
export const alerts = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await listAlerts(deps, s.userId, new URL(req.url).searchParams.get("cursor")));
});

/** GET /api/attendance: your attendance per course, with what it means for the 75% rule. */
export const attendance = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await getAttendance(deps, s.userId));
});

/** GET /api/exams: your grades, GPA and CGPA by semester, and your exam seating plan. */
export const exams = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await getExams(deps, s.userId));
});

/** Survey answers with comments can pass the usual 8 KB. */
const SURVEY_BODY_BYTES = 48 * 1024;

/** GET /api/surveys: pending teacher surveys, how they'll be filled, and what was sent. */
export const surveys = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await getSurveys(deps, s.userId));
});

/** PUT /api/surveys: "I'll fill them myself", or "Fill them for me" with these answers (needs confirm: true). */
export const saveSurveys = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    const input = await readJson(req, saveInput, { maxBytes: SURVEY_BODY_BYTES });
    await saveSurveyPrefs(deps, s.userId, input);
    deps.log.info("Saved survey choice", { mode: input.mode });
    return json({ ok: true });
  },
  { write: true },
);

/** POST /api/surveys/preview: exactly what these answers would send, survey by survey. Changes nothing. */
export const previewSurveyAnswers = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    const { prefs } = await readJson(req, z.object({ prefs: prefsInput }), { maxBytes: SURVEY_BODY_BYTES });
    return json({ surveys: await previewSurveys(deps, s.userId, prefs as SurveyPrefs) });
  },
  { write: true },
);

/** GET /api/today: today's classes, whether each was marked, and the next day with classes. */
export const today = route(async (req, deps) => {
  const s = await requireSession(deps, req);
  return json(await getToday(deps, s.userId));
});

const originOf = (req: Request, deps: WebDeps) => deps.appOrigin ?? new URL(req.url).origin;

/** POST /api/widget-keys: connect an Android widget. Returns the key once, inside an app link. */
export const createWidget = route(
  async (req, deps) => {
    const s = await requireSession(deps, req);
    return json(await createWidgetKey(deps, s.userId, originOf(req, deps)), 201);
  },
  { write: true },
);

/** DELETE /api/widget-keys/:id: disconnect a widget. */
export const deleteWidget = route(
  async (req, deps, params) => {
    const s = await requireSession(deps, req);
    const id = z.uuid().safeParse(params.id);
    if (!id.success) throw new HttpError(404, "NO_WIDGET", "That widget isn't connected.");
    await removeWidgetKey(deps, s.userId, id.data);
    return json({ ok: true });
  },
  { write: true },
);

/** GET /api/widget/today: the widget's card. Authorised by the widget key, never a cookie. */
export const widgetCard = route(async (req, deps) => {
  const userId = await requireWidgetKey(deps, req);
  return json(await widgetToday(deps, userId, originOf(req, deps)), 200, { "cache-control": "no-store" });
});

/**
 * DELETE /api/widget/key: the app disconnecting itself. Bearer-authorised like the card, so no
 * Origin check (a browser can't attach someone's widget key on its own). Always 200.
 */
export const widgetDisconnect = route(async (req, deps) => {
  await revokeOwnWidgetKey(deps, req);
  return json({ ok: true });
});

/** PUT /api/widget/push-token: the app's Firebase token. Bearer-authorised like the card, so no Origin check. */
export const widgetPushToken = route(async (req, deps) => {
  const { token } = await readJson(req, z.object({ token: z.string().min(20).max(4096).regex(/^[\w:.-]+$/) }));
  await saveWidgetPushToken(deps, req, token);
  return json({ ok: true });
});

/** GET /api/config: public settings the browser needs. */
export const config = route(async (_req, deps) => json({ vapidPublicKey: deps.vapidPublicKey ?? null }));
