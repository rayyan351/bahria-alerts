import { schema, type DbHandle } from "@bahria-alerts/db";
import { createTestDb } from "@bahria-alerts/db/testing";
import { PortalError, type CmsCredentials, type PortalErrorCode } from "@bahria-alerts/portal-client";
import { generateVaultKeys, open } from "@bahria-alerts/vault";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger, SignInPortal, WebDeps } from "../src/server/deps.js";
import { alertAction } from "../src/server/alerts.js";
import * as api from "../src/server/routes.js";
import { SESSION_COOKIE } from "../src/server/session.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseSurveyForm } from "@bahria-alerts/portal-client";

/*
 * Every API route against a real Postgres engine (PGlite, in memory) and a fake CMS sign-in.
 */

const ORIGIN = "https://app.test";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const SARA = "02-134241-055";
const ALI = "02-134241-077";
const keys = generateVaultKeys();

class FakeCms {
  passwords: Record<string, string> = { [SARA]: "sara-pw", [ALI]: "ali-pw" };
  /** Error codes to throw on the next sign-ins, in order. */
  failures: PortalErrorCode[] = [];
  calls: string[] = [];
  /** Sign-in lands on the teacher surveys (the password is still right). */
  surveysPending = false;
  portal = (): SignInPortal => ({
    signIn: async (c: CmsCredentials) => {
      this.calls.push(c.enrollment);
      const code = this.failures.shift();
      if (code) throw new PortalError(code, `fake ${code}`);
      if (this.passwords[c.enrollment] !== c.password) throw new PortalError("LOGIN_FAILED", "rejected");
      return { surveysPending: this.surveysPending };
    },
  });
}

const logged: string[] = [];
const log: Logger = { info: (m) => logged.push(m), warn: (m) => logged.push(m), error: (m) => logged.push(m) };

let handle: DbHandle;
let cms: FakeCms;
let clock: Date;
let deps: WebDeps;
const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };

beforeEach(async () => {
  handle = await createTestDb();
  cms = new FakeCms();
  clock = new Date("2026-11-16T10:00:00+05:00");
  logged.length = 0;
  deps = { db: handle.db, now: () => clock, createPortal: cms.portal, vaultPublicKey: keys.publicKey, vapidPublicKey: "BPublicVapidKey", appOrigin: undefined, log };
});

afterEach(async () => {
  await handle.close();
});

interface Opts { body?: unknown; cookie?: string | null; origin?: string | null; ip?: string; contentType?: string }

function req(method: string, path: string, o: Opts = {}): Request {
  const headers = new Headers({ "x-forwarded-for": o.ip ?? "203.0.113.7", "user-agent": "Test Browser" });
  if (o.origin !== null) headers.set("origin", o.origin ?? ORIGIN);
  if (o.cookie) headers.set("cookie", `${SESSION_COOKIE}=${o.cookie}`);
  if (o.body !== undefined) headers.set("content-type", o.contentType ?? "application/json");
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(o.body !== undefined ? { body: typeof o.body === "string" ? o.body : JSON.stringify(o.body) } : {}) });
}

const cookieOf = (res: Response) => /__Host-ba_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? null;
const body = async (res: Response) => (await res.json()) as Record<string, any>;

async function signIn(enrollment = SARA, password = cms.passwords[enrollment]!, o: Opts = {}) {
  return api.signIn(req("POST", "/api/session", { body: { enrollment, password }, ...o }), deps, {});
}

async function signedIn(enrollment = SARA): Promise<{ cookie: string; userId: string }> {
  const res = await signIn(enrollment);
  expect(res.status).toBe(200);
  const [acc] = await handle.db.select().from(schema.portalAccounts).where(eq(schema.portalAccounts.enrollment, enrollment));
  return { cookie: cookieOf(res)!, userId: acc!.userId };
}

describe("signing in with the CMS account", () => {
  it("checks the password with the CMS, seals it, and starts a session", async () => {
    const res = await signIn(" 02-134241-055 ", "sara-pw");
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({ ok: true, isNew: true });
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-ba_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=7776000$/);
    expect(cms.calls).toEqual([SARA]);

    const [acc] = await handle.db.select().from(schema.portalAccounts);
    expect(acc).toMatchObject({ enrollment: SARA, status: "active", nextCheckAt: clock });
    expect(open(keys.privateKey, acc!.sealedPassword!, SARA)).toBe("sara-pw");
  });

  it("never stores the password or the session token in readable form", async () => {
    const res = await signIn();
    const token = cookieOf(res)!;
    const dump = JSON.stringify([
      await handle.db.select().from(schema.portalAccounts), await handle.db.select().from(schema.sessions),
      await handle.db.select().from(schema.signInAttempts), await handle.db.select().from(schema.users),
    ]);
    expect(dump).not.toContain("sara-pw");
    expect(dump).not.toContain(token);
    expect(dump.match(/02-134241-055/g)).toHaveLength(1); // only portal_accounts.enrollment, not the rate-limit keys
    expect(logged.join(" ")).not.toContain(SARA);
  });

  it("a wrong password: a clear error, no account, no cookie", async () => {
    const res = await signIn(SARA, "nope");
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe("WRONG_PASSWORD");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await handle.db.select().from(schema.users)).toEqual([]);
  });

  it("at most 3 tries per enrollment per 15 minutes, so the CMS account never gets locked", async () => {
    for (let i = 0; i < 3; i++) expect((await signIn(SARA, "nope")).status).toBe(401);
    const blocked = await signIn(SARA, "sara-pw");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("900");
    expect(cms.calls).toHaveLength(3); // the 4th never reached the CMS

    advance(15 * MIN + 1000);
    expect((await signIn(SARA, "sara-pw")).status).toBe(200);
  });

  it("tries sent at the same moment can't slip past the limit together", async () => {
    const statuses = (await Promise.all(Array.from({ length: 8 }, () => signIn(SARA, "nope")))).map((r) => r.status);
    expect(statuses.filter((x) => x === 401)).toHaveLength(3);
    expect(statuses.filter((x) => x === 429)).toHaveLength(5);
    expect(cms.calls).toHaveLength(3);
  });

  it("at most 10 tries per network per hour", async () => {
    for (let i = 0; i < 10; i++) await signIn(`02-134241-${String(100 + i)}`, "x");
    expect((await signIn(ALI)).status).toBe(429);
    expect((await signIn(ALI, "ali-pw", { ip: "198.51.100.2" })).status).toBe(200);
  });

  it("refuses a malformed enrollment without calling the CMS or using up a try", async () => {
    const res = await signIn("hello", "x");
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe("BAD_ENROLLMENT");
    expect(cms.calls).toEqual([]);
    expect(await handle.db.select().from(schema.signInAttempts)).toEqual([]);
  });

  it("says plainly when the CMS is down or has changed", async () => {
    cms.failures = ["PORTAL_UNAVAILABLE", "LAYOUT_CHANGED"];
    expect((await body(await signIn())).error.code).toBe("PORTAL_DOWN");
    const changed = await signIn();
    expect(changed.status).toBe(502);
    expect((await body(changed)).error.code).toBe("PORTAL_CHANGED");
  });

  it("landing on the teacher surveys still means the password is right (live, 23 Dec 2026)", async () => {
    cms.surveysPending = true;
    expect((await signIn()).status).toBe(200);
    const [acc] = await handle.db.select().from(schema.portalAccounts);
    expect(acc!.surveyLockedAt).toEqual(clock);
  });

  it("signing in again resumes a paused account with the new password, same person", async () => {
    const first = await signedIn();
    await handle.db.update(schema.portalAccounts).set({ status: "wrong_password", loginFailures: 2 }).where(eq(schema.portalAccounts.userId, first.userId));
    cms.passwords[SARA] = "new-pw";
    const res = await signIn(SARA, "new-pw");
    expect(await body(res)).toEqual({ ok: true, isNew: false });
    const [acc] = await handle.db.select().from(schema.portalAccounts);
    expect(acc).toMatchObject({ userId: first.userId, status: "active", loginFailures: 0 });
    expect(open(keys.privateKey, acc!.sealedPassword!, SARA)).toBe("new-pw");
  });

  it("the owner signing in on the web becomes the same person as the checker's owner", async () => {
    const [owner] = await handle.db.insert(schema.users).values({ email: "owner@example.com", isOwner: true }).returning();
    await handle.db.insert(schema.portalAccounts).values({ userId: owner!.id, enrollment: ALI });
    const { cookie } = await signedIn(ALI);
    expect((await body(await api.me(req("GET", "/api/me", { cookie }), deps, {}))).isOwner).toBe(true);
  });

  it("refuses writes from other sites and bodies that aren't JSON", async () => {
    expect((await signIn(SARA, "sara-pw", { origin: "https://evil.example" })).status).toBe(403);
    expect((await signIn(SARA, "sara-pw", { origin: null })).status).toBe(403);
    expect((await signIn(SARA, "sara-pw", { contentType: "text/plain" })).status).toBe(415);
    expect((await api.signIn(req("POST", "/api/session", { body: "{nope" }), deps, {})).status).toBe(400);
    expect(cms.calls).toEqual([]);
  });

  it("an unexpected failure is a plain 500 that leaks nothing", async () => {
    deps.vaultPublicKey = "broken";
    const res = await signIn();
    expect(res.status).toBe(500);
    expect(await body(res)).toEqual({ error: { code: "UNEXPECTED", message: "Something went wrong on our side. Please try again." } });
  });
});

describe("sessions", () => {
  const me = (cookie: string | null) => api.me(req("GET", "/api/me", { cookie }), deps, {});

  it("no cookie, a forged cookie, or an expired session: signed out", async () => {
    expect((await me(null)).status).toBe(401);
    expect((await me("A".repeat(43))).status).toBe(401);
    expect((await me("not a token")).status).toBe(401);
    const { cookie } = await signedIn();
    advance(91 * DAY);
    const res = await me(cookie);
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("using the app keeps you signed in", async () => {
    const { cookie } = await signedIn();
    for (let i = 0; i < 4; i++) {
      advance(60 * DAY);
      expect((await me(cookie)).status).toBe(200);
    }
  });

  it("signing out ends the session for good", async () => {
    const { cookie } = await signedIn();
    expect((await api.signOut(req("DELETE", "/api/session", { cookie }), deps, {})).headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await me(cookie)).status).toBe(401);
    expect(await handle.db.select().from(schema.sessions)).toEqual([]);
  });
});

describe("account, courses and devices", () => {
  async function enrol(userId: string, title: string) {
    const [c] = await handle.db.insert(schema.courses).values({ semesterCode: "20263", semesterEncodedId: "MjAyNjM%3D", offeredCourseId: title, encodedId: title, title }).returning();
    await handle.db.insert(schema.enrollments).values({ userId, courseId: c!.id });
    return c!.id;
  }
  const device = (endpoint = "https://fcm.googleapis.com/fcm/send/abc", deviceLabel?: string) => ({ endpoint, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA", auth: "tBHItJI5svbpez7KI4CCXg" }, ...(deviceLabel ? { deviceLabel } : {}) });

  it("shows the account's status, courses and devices, and never the sealed password", async () => {
    const { cookie, userId } = await signedIn();
    await enrol(userId, "COAL Lab");
    await api.subscribe(req("POST", "/api/push", { cookie, body: device(undefined, "Sara's phone") }), deps, {});
    const res = await body(await api.me(req("GET", "/api/me", { cookie }), deps, {}));
    expect(res).toMatchObject({ enrollment: SARA, status: "active", lastCheckedAt: null, surveyLocked: false, sessions: 1, isOwner: false, pushAvailable: true });
    expect(res.courses).toEqual([{ id: expect.any(String), title: "COAL Lab", muted: false }]);
    expect(res.devices).toEqual([{ id: expect.any(String), label: "Sara's phone", addedAt: clock.toISOString(), lastDeliveredAt: null }]);
    expect(JSON.stringify(res)).not.toContain("v1.");
  });

  it("mutes and unmutes your own courses only", async () => {
    const { cookie, userId } = await signedIn();
    const coal = await enrol(userId, "COAL Lab");
    const other = await signedIn(ALI);
    const theirs = await enrol(other.userId, "Physics");
    const patch = (id: string, muted: unknown) => api.updateCourse(req("PATCH", `/api/courses/${id}`, { cookie, body: { muted } }), deps, { courseId: id });

    expect((await patch(coal, true)).status).toBe(200);
    expect((await handle.db.select().from(schema.enrollments).where(eq(schema.enrollments.courseId, coal)))[0]!.muted).toBe(true);
    expect((await patch(theirs, true)).status).toBe(404);
    expect((await patch("not-a-uuid", true)).status).toBe(404);
    expect((await patch(coal, "yes")).status).toBe(400);
  });

  it("saves a device once, updates it on re-subscribe, and moves it when someone else signs in on it", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const sub = (cookie: string, d: unknown) => api.subscribe(req("POST", "/api/push", { cookie, body: d }), deps, {});
    expect((await sub(sara.cookie, device())).status).toBe(200);
    expect((await sub(sara.cookie, device())).status).toBe(200);
    expect(await handle.db.select().from(schema.pushSubscriptions)).toHaveLength(1);
    await sub(ali.cookie, device());
    const rows = await handle.db.select().from(schema.pushSubscriptions);
    expect(rows.map((r) => r.userId)).toEqual([ali.userId]);
  });

  it("refuses bad subscriptions, too many devices, and push before it's set up", async () => {
    const { cookie } = await signedIn();
    const sub = (d: unknown) => api.subscribe(req("POST", "/api/push", { cookie, body: d }), deps, {});
    expect((await sub(device("http://insecure.example/x"))).status).toBe(400);
    expect((await sub({ endpoint: "https://x.example/1" })).status).toBe(400);
    for (let i = 0; i < 10; i++) expect((await sub(device(`https://push.example/${i}`))).status).toBe(200);
    const tooMany = await sub(device("https://push.example/11"));
    expect(tooMany.status).toBe(409);
    deps.vapidPublicKey = undefined;
    expect((await body(await sub(device("https://push.example/0")))).error.code).toBe("PUSH_OFF");
  });

  it("removes your own devices, never someone else's", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    await api.subscribe(req("POST", "/api/push", { cookie: sara.cookie, body: device("https://push.example/sara") }), deps, {});
    const [row] = await handle.db.select().from(schema.pushSubscriptions);
    await api.unsubscribe(req("DELETE", "/api/push", { cookie: ali.cookie, body: { id: row!.id } }), deps, {});
    expect(await handle.db.select().from(schema.pushSubscriptions)).toHaveLength(1);
    await api.unsubscribe(req("DELETE", "/api/push", { cookie: sara.cookie, body: { endpoint: "https://push.example/sara" } }), deps, {});
    expect(await handle.db.select().from(schema.pushSubscriptions)).toEqual([]);
  });

  it("delete my data: needs the phrase, then removes everything about you and signs you out", async () => {
    const { cookie, userId } = await signedIn();
    const coal = await enrol(userId, "COAL Lab");
    await api.subscribe(req("POST", "/api/push", { cookie, body: device() }), deps, {});
    await handle.db.insert(schema.events).values({ kind: "attendance_marked", audience: "personal", userId, payload: {} });
    await handle.db.insert(schema.events).values({ kind: "item_created", audience: "class", courseId: coal, payload: {} });
    const del = (b: unknown) => api.deleteMe(req("DELETE", "/api/me", { cookie, body: b }), deps, {});

    expect((await del({ confirm: "yes" })).status).toBe(400);
    const res = await del({ confirm: "delete my data" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    for (const table of [schema.users, schema.portalAccounts, schema.sessions, schema.pushSubscriptions, schema.enrollments]) {
      expect(await handle.db.select().from(table)).toEqual([]);
    }
    const left = await handle.db.select().from(schema.events);
    expect(left.map((e) => e.audience)).toEqual(["class"]); // class-wide data isn't theirs
    expect((await api.me(req("GET", "/api/me", { cookie }), deps, {})).status).toBe(401);
  });
});

describe("the alerts page", () => {
  it("shows your own and your courses' alerts, never someone else's, newest first, in pages", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const course = async (title: string) => (await handle.db.insert(schema.courses).values({ semesterCode: "20263", semesterEncodedId: "s", offeredCourseId: title, encodedId: title, title }).returning())[0]!.id;
    const coal = await course("COAL Lab");
    const physics = await course("Physics");
    const muted = await course("Muted Course");
    await handle.db.insert(schema.enrollments).values([{ userId: sara.userId, courseId: coal }, { userId: sara.userId, courseId: muted, muted: true }, { userId: ali.userId, courseId: physics }]);
    const [lab] = await handle.db.insert(schema.items).values({ courseId: coal, type: "assignment", key: "9", title: "Lab 09", data: {} }).returning();
    await handle.db.insert(schema.itemStatus).values({ userId: sara.userId, itemId: lab!.id, submitted: true, checkedAt: clock });

    const at = (minAgo: number) => new Date(clock.getTime() - minAgo * MIN);
    await handle.db.insert(schema.events).values([
      { kind: "item_created", audience: "class", courseId: coal, payload: { title: "Lab 10" }, createdAt: at(5) },
      { kind: "attendance_marked", audience: "personal", userId: sara.userId, payload: { courseTitle: "LA" }, createdAt: at(4) },
      { kind: "attendance_marked", audience: "personal", userId: ali.userId, payload: { courseTitle: "ALI ONLY" }, createdAt: at(3) },
      { kind: "item_created", audience: "class", courseId: physics, payload: { title: "PHYSICS ONLY" }, createdAt: at(2) },
      { kind: "item_created", audience: "class", courseId: muted, payload: { title: "MUTED" }, createdAt: at(2) },
      { kind: "reminder_24h", audience: "class", courseId: coal, itemId: lab!.id, payload: { title: "SUBMITTED" }, createdAt: at(1) },
      { kind: "item_created", audience: "class", courseId: coal, payload: { title: "TOO OLD" }, createdAt: at(31 * 24 * 60) },
    ]);

    const res = await body(await api.alerts(req("GET", "/api/alerts", { cookie: sara.cookie }), deps, {}));
    expect(res.alerts.map((a: any) => [a.kind, a.course])).toEqual([["attendance_marked", null], ["item_created", "COAL Lab"]]);
    expect(res.next).toBeNull();
    expect(JSON.stringify(res)).not.toMatch(/ALI ONLY|PHYSICS ONLY|MUTED|SUBMITTED|TOO OLD/);
  });

  it("pages through long histories without repeats or gaps", async () => {
    const { cookie, userId } = await signedIn();
    const rows = Array.from({ length: 65 }, (_, i) => ({ kind: "attendance_marked", audience: "personal", userId, payload: { n: i }, createdAt: new Date(clock.getTime() - Math.floor(i / 2) * MIN) }));
    await handle.db.insert(schema.events).values(rows);
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const page: Record<string, any> = await body(await api.alerts(req("GET", `/api/alerts${cursor ? `?cursor=${cursor}` : ""}`, { cookie }), deps, {}));
      seen.push(...page.alerts.map((a: any) => a.payload.n));
      cursor = page.next;
    } while (cursor);
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 65 }, (_, i) => i));
    expect((await api.alerts(req("GET", "/api/alerts?cursor=garbage", { cookie }), deps, {})).status).toBe(400);
  });
});

describe("buttons on alerts", () => {
  it("only where the app has the next step, and a stamp for what you've submitted", async () => {
    const sara = await signedIn();
    const [coal] = await handle.db.insert(schema.courses).values({ semesterCode: "20263", semesterEncodedId: "MjAyNjM=", offeredCourseId: "151745", encodedId: "MTUxNzQ1", title: "COAL Lab" }).returning();
    await handle.db.insert(schema.enrollments).values({ userId: sara.userId, courseId: coal!.id });
    const item = async (key: string) => (await handle.db.insert(schema.items).values({ courseId: coal!.id, type: "assignment", key, title: key, data: {} }).returning())[0]!.id;
    const open = await item("open");
    const done = await item("done");
    await handle.db.insert(schema.itemStatus).values({ userId: sara.userId, itemId: done, submitted: true, checkedAt: clock });

    const at = (n: number) => new Date(clock.getTime() - n * MIN);
    await handle.db.insert(schema.events).values([
      { kind: "item_created", audience: "class", courseId: coal!.id, itemId: open, payload: { itemType: "assignment", title: "open" }, createdAt: at(1) },
      { kind: "item_created", audience: "class", courseId: coal!.id, itemId: done, payload: { itemType: "assignment", title: "done" }, createdAt: at(2) },
      { kind: "attendance_marked", audience: "personal", userId: sara.userId, payload: {}, createdAt: at(3) },
      { kind: "account_paused", audience: "personal", userId: sara.userId, payload: { reason: "wrong_password" }, createdAt: at(4) },
      { kind: "survey_lock", audience: "personal", userId: sara.userId, payload: {}, createdAt: at(5) },
    ]);

    const res = await body(await api.alerts(req("GET", "/api/alerts", { cookie: sara.cookie }), deps, {}));
    const by = Object.fromEntries(res.alerts.map((a: any) => [a.payload.title ?? a.kind, a]));
    expect(by.open).toMatchObject({ action: null, submitted: false }); // no LMS links: they couldn't sign you in
    expect(by.done).toMatchObject({ action: null, submitted: true });
    expect(by.attendance_marked.action).toEqual({ label: "See your attendance", href: "/attendance", external: false, primary: false });
    expect(by.account_paused.action).toEqual({ label: "Sign in again", href: "/signin", external: false, primary: true });
    expect(by.survey_lock.action).toMatchObject({ label: "Teacher surveys", href: "/surveys", external: false });
    expect(JSON.stringify(res)).not.toContain("lms.bahria.edu.pk");
  });

  it("someone else's submission never shows as yours", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const [c] = await handle.db.insert(schema.courses).values({ semesterCode: "20263", semesterEncodedId: "s", offeredCourseId: "1", encodedId: "o", title: "C" }).returning();
    await handle.db.insert(schema.enrollments).values([{ userId: sara.userId, courseId: c!.id }, { userId: ali.userId, courseId: c!.id }]);
    const [it1] = await handle.db.insert(schema.items).values({ courseId: c!.id, type: "assignment", key: "1", title: "A1", data: {} }).returning();
    await handle.db.insert(schema.itemStatus).values({ userId: ali.userId, itemId: it1!.id, submitted: true, checkedAt: clock });
    await handle.db.insert(schema.events).values({ kind: "item_created", audience: "class", courseId: c!.id, itemId: it1!.id, payload: { title: "A1" } });

    const [a] = (await body(await api.alerts(req("GET", "/api/alerts", { cookie: sara.cookie }), deps, {}))).alerts;
    expect(a).toMatchObject({ submitted: false });
  });
});

describe("attendance", () => {
  it("counts what's left of each course's semester allowance (25% of weekly hours x 16), weakest first", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    await handle.db.update(schema.portalAccounts).set({ lastCheckedAt: clock }).where(eq(schema.portalAccounts.userId, sara.userId));
    const row = (userId: string, courseCode: string, presentHours: number, absentHours: number, extra: Record<string, unknown> = {}) => ({
      userId, courseCode, courseTitle: `${courseCode} title`, presentHours, absentHours, totalHours: presentHours + absentHours, percentage: null, ...extra,
    });
    const tt = (weeklyHours: number, sessionHours: number | null = null) => ({ weeklyHours, sessionHours, scheduleSource: "timetable", scheduleCheckedAt: clock });
    await handle.db.insert(schema.attendanceSnapshots).values([
      row(sara.userId, "SAFE", 27, 3, tt(3)), // 12 allowed, 9 left
      row(sara.userId, "EDGE", 20, 10.5, tt(3, 1.5)), // 1.5 left: one class
      row(sara.userId, "OVER", 20, 13, tt(3)), // 1 over
      row(sara.userId, "OLD", 10, 2, { creditHours: 2 }), // saved before schedules: credit hours stand in, 8 allowed
      row(sara.userId, "NEW", 0, 0),
      row(ali.userId, "ALI-ONLY", 1, 9, tt(3)),
    ]);

    const res = await body(await api.attendance(req("GET", "/api/attendance", { cookie: sara.cookie }), deps, {}));
    expect(res).toMatchObject({ minPercent: 75, semesterWeeks: 16, checkedAt: clock.toISOString() });
    expect(res.courses.map((c: any) => [c.code, c.state, c.allowedAbsentHours, c.leftHours, c.classesLeft, c.overByHours])).toEqual([
      ["OVER", "over", 12, 0, 0, 1],
      ["EDGE", "edge", 12, 1.5, 1, null],
      ["OLD", "safe", 8, 6, null, null],
      ["SAFE", "safe", 12, 9, null, null],
      ["NEW", "unknown", null, null, null, null],
    ]);
    expect(res.courses.find((c: any) => c.code === "OLD")).toMatchObject({ weeklyHours: 2, scheduleSource: "credits" });
    expect(res.counts).toEqual({ safe: 2, edge: 1, over: 1, unknown: 1 });
    expect(JSON.stringify(res)).not.toMatch(/ALI-ONLY/);
  });

  it("is empty before the first check, and needs you signed in", async () => {
    const sara = await signedIn();
    expect(await body(await api.attendance(req("GET", "/api/attendance", { cookie: sara.cookie }), deps, {}))).toEqual({
      minPercent: 75, semesterWeeks: 16, checkedAt: null, courses: [], counts: { safe: 0, edge: 0, over: 0, unknown: 0 },
    });
    expect((await api.attendance(req("GET", "/api/attendance"), deps, {})).status).toBe(401);
  });
});

describe("exams", () => {
  it("your CGPA, each semester's GPA and grades newest first, and your seating plan: yours only", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    await handle.db.insert(schema.resultSemesters).values([
      { userId: sara.userId, label: "Fall-2025", position: 0, gpa: 3.26, cgpa: 3.26 },
      { userId: sara.userId, label: "Spring-2026", position: 1, gpa: 2.79, cgpa: 3.01 },
      { userId: sara.userId, label: "Fall-2026", position: 2, gpa: null, cgpa: null },
      { userId: ali.userId, label: "Fall-2025", position: 0, gpa: 4, cgpa: 4 },
    ]);
    const result = (userId: string, resultKey: string, semester: string | null, grade: string | null) => ({
      userId, resultKey, courseCode: resultKey.split("#")[0]!, courseTitle: `${resultKey} title`, grade, semester, creditHours: 3, gradePoints: grade ? 3 : null,
    });
    await handle.db.insert(schema.resultSnapshots).values([
      result(sara.userId, "CSC 210#1", "Spring-2026", "A-"),
      result(sara.userId, "GSC 221#1", "Fall-2025", "B"),
      result(sara.userId, "CSC 221#1", "Fall-2026", null),
      result(sara.userId, "OLD 100#1", null, "C"),
      result(ali.userId, "ALI 999#1", "Fall-2025", "A"),
    ]);
    await handle.db.insert(schema.examSeating).values({
      userId: sara.userId, state: "published", fingerprint: "fp", checkedAt: clock, publishedAt: clock,
      tables: [{ caption: "Finals", headers: ["Course", "Room", "Seat"], rows: [["Linear Algebra", "Hall-A", "<b>A-17</b>"]] }],
    });

    const res = await body(await api.exams(req("GET", "/api/exams", { cookie: sara.cookie }), deps, {}));
    expect(res.cgpa).toEqual({ value: 3.01, after: "Spring-2026" });
    expect(res.semesters.map((s: any) => [s.label, s.gpa, s.courses.map((c: any) => [c.code, c.grade])])).toEqual([
      ["Fall-2026", null, [["CSC 221", null]]],
      ["Spring-2026", 2.79, [["CSC 210", "A-"]]],
      ["Fall-2025", 3.26, [["GSC 221", "B"]]],
    ]);
    // Stored as text and returned as text: React escapes it when shown.
    expect(res.seating).toMatchObject({ state: "published", tables: [{ rows: [["Linear Algebra", "Hall-A", "<b>A-17</b>"]] }] });
    expect(res.seating).toMatchObject({ papers: null, exam: null });
    expect(JSON.stringify(res)).not.toContain("ALI 999");
  });

  it("a plan in the CMS's layout comes back as papers, without the fee status older rows still hold", async () => {
    const sara = await signedIn();
    await handle.db.insert(schema.examSeating).values({
      userId: sara.userId, state: "published", fingerprint: "fp", checkedAt: clock, publishedAt: clock,
      tables: [{
        caption: "Final-Term, Fall-2026", headers: ["#", "Title", "Class", "Date", "Session", "Start Time", "Room", "Row", "Column", "Status", "Fee Defaulter", "Surveys"],
        rows: [["1", "Linear Algebra", "BS-3 (A)", "29/12/2026", "Session - III", "02:30 PM", "E-210", "3", "4", "N/A", "No", "Completed"]],
      }],
    });
    const { seating } = await body(await api.exams(req("GET", "/api/exams", { cookie: sara.cookie }), deps, {}));
    expect(seating).toMatchObject({ exam: "Final-Term, Fall-2026", tables: [], papers: [{ title: "Linear Algebra", date: "2026-12-29", start: "14:30", room: "E-210", row: "3", column: "4" }] });
    expect(JSON.stringify(seating)).not.toMatch(/Defaulter|Completed/);
  });

  it("is empty before the first check, hides a taken-down plan's tables, and needs you signed in", async () => {
    const sara = await signedIn();
    expect(await body(await api.exams(req("GET", "/api/exams", { cookie: sara.cookie }), deps, {}))).toEqual({ cgpa: null, semesters: [], seating: null, community: null });
    await handle.db.insert(schema.examSeating).values({ userId: sara.userId, state: "none", checkedAt: clock, tables: [{ caption: null, headers: [], rows: [["stale"]] }] });
    expect((await body(await api.exams(req("GET", "/api/exams", { cookie: sara.cookie }), deps, {}))).seating).toEqual({ state: "none", exam: null, papers: null, tables: [], publishedAt: null, checkedAt: clock.toISOString() });
    expect((await api.exams(req("GET", "/api/exams"), deps, {})).status).toBe(401);
  });

  it("alerts about results and seating plans open the Exams screen", () => {
    expect(alertAction("seating_plan")).toEqual({ label: "See your seating plan", href: "/exams#seating", external: false, primary: true });
    expect(alertAction("gpa_posted")).toEqual({ label: "See your results", href: "/exams", external: false, primary: false });
    expect(alertAction("result_posted")?.href).toBe("/exams");
  });
});

describe("today", () => {
  it("today's classes in order, whether each finished one was marked, and the next day with classes", async () => {
    // The clock is Monday 16 Nov, 10:00 am Karachi time.
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const cls = (userId: string, weekDay: number, hour: number, minutes: number, courseCode: string | null, courseTitle: string) =>
      ({ userId, weekDay, startMinute: hour * 60, minutes, offeredCourseId: "1", courseTitle, courseCode, room: "E-307" });
    await handle.db.insert(schema.timetableClasses).values([
      cls(sara.userId, 1, 9.5, 60, "GSC 121", "Linear Algebra"), // on now
      cls(sara.userId, 1, 8, 60, "CSL 221", "DSA Lab"), // finished, marked
      cls(sara.userId, 1, 12, 60, "ENG 134", "Communication Skills"), // later
      cls(sara.userId, 2, 8.5, 120, "CSC 221", "DSA"), // tomorrow
      cls(ali.userId, 1, 8, 60, "X", "ALI ONLY"),
    ]);
    await handle.db.insert(schema.attendanceSnapshots).values({
      userId: sara.userId, courseCode: "CSL 221", courseTitle: "DSA Lab", presentHours: 27, absentHours: 3, totalHours: 30, percentage: null,
      weeklyHours: 3, sessionHours: 3, scheduleSource: "timetable",
    });
    await handle.db.insert(schema.events).values([
      { kind: "attendance_marked", audience: "personal", userId: sara.userId, createdAt: new Date("2026-11-16T09:15:00+05:00"), payload: { courseCode: "CSL 221", presentDelta: 1, absentDelta: 0 } },
      { kind: "attendance_marked", audience: "personal", userId: ali.userId, createdAt: new Date("2026-11-16T09:15:00+05:00"), payload: { courseCode: "GSC 121", presentDelta: 0, absentDelta: 1 } },
    ]);

    const res = await body(await api.today(req("GET", "/api/today", { cookie: sara.cookie }), deps, {}));
    expect(res.hasTimetable).toBe(true);
    expect(res.today.map((c: any) => [c.courseTitle, c.start, c.mark.state])).toEqual([
      ["DSA Lab", new Date("2026-11-16T08:00:00+05:00").toISOString(), "present"],
      ["Linear Algebra", new Date("2026-11-16T09:30:00+05:00").toISOString(), "unmarked"], // Ali's absence is his own
      ["Communication Skills", new Date("2026-11-16T12:00:00+05:00").toISOString(), "unmarked"],
    ]);
    expect(res.today[0].allowance).toEqual({ state: "safe", leftHours: 9, classesLeft: 3, overByHours: null });
    expect(res.next).toMatchObject({ daysAhead: 1, classes: [{ courseTitle: "DSA", mark: null }] });
    expect(JSON.stringify(res)).not.toContain("ALI ONLY");
  });

  it("without a timetable yet, says so; signed out, refused", async () => {
    const sara = await signedIn();
    expect(await body(await api.today(req("GET", "/api/today", { cookie: sara.cookie }), deps, {}))).toMatchObject({ hasTimetable: false, today: [], next: null });
    expect((await api.today(req("GET", "/api/today"), deps, {})).status).toBe(401);
  });
});

describe("the Android widget", () => {
  const card = (key: string | null) => {
    const r = req("GET", "/api/widget/today", { origin: null });
    if (key) r.headers.set("authorization", `Bearer ${key}`);
    return api.widgetCard(r, deps, {});
  };

  it("connecting gives a read-only key inside an app link; the key fetches only the Today card", async () => {
    const sara = await signedIn();
    const res = await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {});
    expect(res.status).toBe(201);
    const { id, key, connectUrl } = await body(res);
    expect(key).toMatch(/^bawk_[\w-]{43}$/);
    expect(connectUrl).toMatch(/^intent:\/\/connect\?key=bawk_.+&origin=https%3A%2F%2Fapp\.test#Intent;scheme=bahriaalerts;package=pk\.bahriaalerts\.app;S\.browser_fallback_url=.+;end$/);
    const [row] = await handle.db.select().from(schema.widgetKeys);
    expect(row!.keyHash).not.toContain(key); // only the hash is stored

    await handle.db.insert(schema.timetableClasses).values({ userId: sara.userId, weekDay: 1, startMinute: 8 * 60, minutes: 60, offeredCourseId: "1", courseTitle: "DSA Lab", courseCode: "CSL 221", room: "Lab-3" });
    const ok = await card(key);
    expect(ok.status).toBe(200);
    expect(await body(ok)).toMatchObject({
      version: 1, date: "Monday 16 Nov", hasTimetable: true, appUrl: "https://app.test/today",
      classes: [{ startLabel: "8:00 am", endLabel: "9:00 am", title: "DSA Lab", room: "Lab-3", mark: "unmarked", allowance: null }],
    });
    // The widget key is not a session: it opens nothing else.
    expect((await api.me(req("GET", "/api/me", { cookie: key }), deps, {})).status).toBe(401);

    expect((await body(await api.me(req("GET", "/api/me", { cookie: sara.cookie }), deps, {}))).widgets).toEqual([{ id, addedAt: clock.toISOString(), lastUsedAt: clock.toISOString() }]);
    expect((await api.deleteWidget(req("DELETE", `/api/widget-keys/${id}`, { cookie: sara.cookie }), deps, { id })).status).toBe(200);
    expect((await card(key)).status).toBe(401);
  });

  it("refuses missing, malformed or unknown keys, someone else's widget, and connecting from another site", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    expect((await card(null)).status).toBe(401);
    expect((await card("not-a-key")).status).toBe(401);
    expect((await card("bawk_unknown")).status).toBe(401);
    const { id } = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await api.deleteWidget(req("DELETE", `/api/widget-keys/${id}`, { cookie: ali.cookie }), deps, { id })).status).toBe(404);
    expect((await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {}, origin: "https://evil.example" }), deps, {})).status).toBe(403);
    expect((await api.createWidget(req("POST", "/api/widget-keys", { body: {} }), deps, {})).status).toBe(401);
  });

  it("keeps at most five per student: connecting another replaces the longest silent", async () => {
    const sara = await signedIn();
    const keys: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      advance(MIN);
      const { key } = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
      expect((await card(key)).status).toBe(200); // the app opens the link and fetches
      keys.push(key);
    }
    expect(await handle.db.select().from(schema.widgetKeys)).toHaveLength(5);
    expect((await card(keys[0]!)).status).toBe(401);
    expect((await card(keys[5]!)).status).toBe(200);
  });

  it("a Connect tap whose link was never opened doesn't count as a widget, and is dropped by the next one", async () => {
    const sara = await signedIn();
    const me = async () => (await body(await api.me(req("GET", "/api/me", { cookie: sara.cookie }), deps, {}))).widgets;
    const first = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect(await me()).toEqual([]); // not connected until the app uses the key
    advance(MIN);
    const second = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await card(first.key)).status).toBe(401);
    expect((await card(second.key)).status).toBe(200);
    expect(await me()).toEqual([{ id: second.id, addedAt: clock.toISOString(), lastUsedAt: clock.toISOString() }]);

    // Connecting again later keeps a widget that is in use, and forgets one silent for a month.
    advance(31 * DAY);
    const third = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await card(second.key)).status).toBe(401);
    expect((await card(third.key)).status).toBe(200);
    advance(MIN);
    await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await card(third.key)).status).toBe(200);
  });

  it("the app hands over its Firebase token with its key; a reconnected phone's token moves to the new key", async () => {
    const sara = await signedIn();
    const put = (key: string | null, payload: unknown) => {
      const r = req("PUT", "/api/widget/push-token", { origin: null, body: payload });
      if (key) r.headers.set("authorization", `Bearer ${key}`);
      return api.widgetPushToken(r, deps, {});
    };
    const TOKEN = "fcm-token_abc:APA91b-0123456789";
    const first = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await card(first.key)).status).toBe(200);
    expect((await put(null, { token: TOKEN })).status).toBe(401);
    expect((await put("bawk_unknown", { token: TOKEN })).status).toBe(401);
    expect((await put(first.key, { token: "bad token with spaces and more" })).status).toBe(400);
    expect((await put(first.key, { token: TOKEN })).status).toBe(200);
    expect((await handle.db.select().from(schema.widgetKeys))[0]!.pushToken).toBe(TOKEN);

    advance(MIN);
    const second = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    expect((await card(second.key)).status).toBe(200);
    expect((await put(second.key, { token: TOKEN })).status).toBe(200);
    const rows = await handle.db.select().from(schema.widgetKeys);
    expect(rows.filter((r) => r.pushToken === TOKEN).map((r) => r.id)).toEqual([second.id]);
  });

  it("the app can disconnect itself with its own key, and nothing else", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const mine = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    const his = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: ali.cookie, body: {} }), deps, {}));
    const bye = (key: string | null) => {
      const r = req("DELETE", "/api/widget/key", { origin: null });
      if (key) r.headers.set("authorization", `Bearer ${key}`);
      return api.widgetDisconnect(r, deps, {});
    };
    expect((await bye(null)).status).toBe(200);
    expect((await bye("bawk_unknown")).status).toBe(200);
    expect((await bye(mine.key)).status).toBe(200);
    expect((await card(mine.key)).status).toBe(401);
    expect((await card(his.key)).status).toBe(200);
  });

  it("deleting your data disconnects every widget", async () => {
    const sara = await signedIn();
    const { key } = await body(await api.createWidget(req("POST", "/api/widget-keys", { cookie: sara.cookie, body: {} }), deps, {}));
    await api.deleteMe(req("DELETE", "/api/me", { cookie: sara.cookie, body: { confirm: "delete my data" } }), deps, {});
    expect((await card(key)).status).toBe(401);
  });
});

describe("courses", () => {
  it("lists your courses with open assignments and what's new, and shows one course's assignments, lecture notes and quizzes", async () => {
    const sara = await signedIn();
    const ali = await signedIn(ALI);
    const [coal] = await handle.db.insert(schema.courses).values({ semesterCode: "20263", semesterEncodedId: "s", offeredCourseId: "151748", encodedId: "t", title: "COAL Lab" }).returning();
    await handle.db.insert(schema.enrollments).values({ userId: sara.userId, courseId: coal!.id });
    const old = new Date(clock.getTime() - 10 * DAY);
    const item = (type: string, key: string, title: string, data: Record<string, unknown>, over: Partial<typeof schema.items.$inferInsert> = {}) =>
      handle.db.insert(schema.items).values({ courseId: coal!.id, type, key, title, data, firstSeenAt: old, ...over }).returning().then((r) => r[0]!);
    const soon = await item("assignment", "9::lab 09#1", "Lab 09", { number: "9", extension: null, hasSolution: false }, { deadlineAt: new Date(clock.getTime() + 2 * DAY), firstSeenAt: clock });
    const later = await item("assignment", "10::lab 10#1", "Lab 10", { number: "10", extension: { label: "Extended", missingOnly: false } }, { deadlineAt: new Date(clock.getTime() + 5 * DAY) });
    const done = await item("assignment", "8::lab 08#1", "Lab 08", { number: "8", solutionFileName: "sol.pdf", extension: null }, { deadlineAt: new Date(clock.getTime() - DAY) });
    await item("assignment", "7::gone#1", "Gone", { number: "7" }, { removedAt: old });
    await item("lecture", "9::stack#1", "Stack", { week: "9", fileNames: [], fileCount: 2, videoLinks: ["https://y.test"] }, { firstSeenAt: clock });
    await item("lecture", "10::queue#1", "Queue", { week: "10", fileNames: ["q.pdf"], videoLinks: [] });
    await item("quiz", "1::quiz 1#1", "Quiz 1", { number: "1", hasQuizFile: true, hasSolution: false });
    await handle.db.insert(schema.itemStatus).values([{ userId: sara.userId, itemId: done.id, submitted: true, checkedAt: clock }, { userId: ali.userId, itemId: soon.id, submitted: true, checkedAt: clock }]);

    const list = await body(await api.listCourses(req("GET", "/api/courses", { cookie: sara.cookie }), deps, {}));
    expect(list.courses).toEqual([{ id: coal!.id, title: "COAL Lab", muted: false, openAssignments: 2, nextDeadline: soon.deadlineAt!.toISOString(), newItems: 2 }]);

    const one = await body(await api.course(req("GET", `/api/courses/${coal!.id}`, { cookie: sara.cookie }), deps, { courseId: coal!.id }));
    expect(one.assignments.map((a: { title: string }) => a.title)).toEqual(["Lab 09", "Lab 10", "Lab 08"]); // open soonest first, then past
    expect(one.assignments[0]).toMatchObject({ isNew: true, submitted: null, hasSolution: false }); // Ali's submission isn't Sara's
    expect(one.assignments[1]).toMatchObject({ extended: true, isNew: false });
    expect(one.assignments[2]).toMatchObject({ submitted: true, hasSolution: true });
    expect(one.lectures).toEqual([
      { id: expect.any(String), week: "10", title: "Queue", files: 1, videos: 0, isNew: false },
      { id: expect.any(String), week: "9", title: "Stack", files: 2, videos: 1, isNew: true },
    ]);
    expect(one.quizzes).toEqual([{ id: expect.any(String), number: "1", title: "Quiz 1", hasFile: true, hasSolution: false, isNew: false }]);

    // Not your course, not a course, or signed out: refused alike.
    expect((await api.course(req("GET", `/api/courses/${coal!.id}`, { cookie: ali.cookie }), deps, { courseId: coal!.id })).status).toBe(404);
    expect((await api.course(req("GET", "/api/courses/x", { cookie: sara.cookie }), deps, { courseId: "x" })).status).toBe(404);
    expect((await api.listCourses(req("GET", "/api/courses"), deps, {})).status).toBe(401);
    expect(await body(await api.listCourses(req("GET", "/api/courses", { cookie: ali.cookie }), deps, {}))).toEqual({ courses: [] });
  });
});

describe("public config", () => {
  it("hands the browser the push public key", async () => {
    expect(await body(await api.config(req("GET", "/api/config"), deps, {}))).toEqual({ vapidPublicKey: "BPublicVapidKey" });
  });
});

describe("community service", () => {
  it("shows the credited activities, newest first, with the total; null before the first read", async () => {
    const sara = await signedIn();
    const get = async () => (await body(await api.exams(req("GET", "/api/exams", { cookie: sara.cookie }), deps, {}))).community;
    expect(await get()).toBeNull();
    await handle.db.update(schema.portalAccounts).set({ communityCheckedAt: clock }).where(eq(schema.portalAccounts.userId, sara.userId));
    await handle.db.insert(schema.communityServices).values([
      { userId: sara.userId, activityKey: "a", semester: "Fall-2025", organization: "Tree plantation drive", completedOn: "2025-10-14", hours: 3 },
      { userId: sara.userId, activityKey: "b", semester: "Fall-2026", organization: "Food packing drive", completedOn: "2026-12-03", hours: 4 },
    ]);
    expect(await get()).toEqual({
      totalHours: 7, checkedAt: clock.toISOString(),
      activities: [
        { semester: "Fall-2026", organization: "Food packing drive", jobTitle: null, completedOn: "2026-12-03", hours: 4 },
        { semester: "Fall-2025", organization: "Tree plantation drive", jobTitle: null, completedOn: "2025-10-14", hours: 3 },
      ],
    });
    expect(alertAction("community_hours")?.href).toBe("/exams#community");
  });
});

describe("teacher surveys", () => {
  const fixture = (name: string) =>
    parseSurveyForm({
      url: "https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v=x",
      body: readFileSync(fileURLToPath(new URL(`../../../packages/portal-client/test/fixtures/cms/${name}`, import.meta.url)), "utf8"),
    });
  const FORM1 = fixture("survey-form-1.html");
  const FORM10 = fixture("survey-form-10.html");
  const ABOUT = { study: "Full Time", disabled: "No", gender: "Male", ageGroup: "22-29", campus: "Collaborative" };
  const prefs = (over: Record<string, unknown> = {}) => ({ base: { preset: "agree" }, courses: {}, about: ABOUT, attendance: "auto", ...over });

  async function seed(userId: string) {
    await handle.db.insert(schema.surveyForms).values([
      { formName: FORM1.formName, formNumber: 1, questions: FORM1.questions, seenAt: clock },
      { formName: FORM10.formName, formNumber: 10, questions: FORM10.questions, seenAt: clock },
    ]);
    const label = "On-Campus Linear Algebra BS (XX)-1 (A) Morning";
    await handle.db.insert(schema.surveyPending).values([
      { userId, surveyKey: `Fall-2026|${FORM10.formName}|${label}`, semester: "Fall-2026", formName: FORM10.formName, courseLabel: label, seenAt: clock },
      { userId, surveyKey: `Fall-2026|${FORM1.formName}|${label}`, semester: "Fall-2026", formName: FORM1.formName, courseLabel: label, seenAt: clock },
    ]);
    await handle.db.insert(schema.attendanceSnapshots).values({ userId, courseCode: "GSC 121", courseTitle: "Linear Algebra", presentHours: 15, absentHours: 5, totalHours: 20, percentage: 75 });
    await handle.db.update(schema.portalAccounts).set({ surveyLockedAt: clock, nextCheckAt: new Date(clock.getTime() + 2 * 60 * MIN) }).where(eq(schema.portalAccounts.userId, userId));
  }

  it("shows what's pending, by course name and form kind, with both forms' questions; manual until they choose", async () => {
    const sara = await signedIn();
    await seed(sara.userId);
    const res = await body(await api.surveys(req("GET", "/api/surveys", { cookie: sara.cookie }), deps, {}));
    expect(res).toMatchObject({ locked: true, mode: "manual", confirmedAt: null, needsAbout: true, history: [] });
    expect(res.pending.map((p: { course: string; kind: string }) => `${p.course} · ${p.kind}`)).toEqual(["Linear Algebra · Course evaluation", "Linear Algebra · Teacher evaluation"]);
    expect(res.forms.map((f: { kind: string }) => f.kind)).toEqual(["Course evaluation", "Teacher evaluation"]);
    expect(res.forms[1].groups.map((g: { name: string }) => g.name)).toEqual(["Instructor", "Course", "Comments"]);
    expect(res.presets.map((p: { id: string }) => p.id)).toEqual(["agree", "mixed_positive", "neutral"]);
    expect((await api.surveys(req("GET", "/api/surveys"), deps, {})).status).toBe(401);
  });

  it("previews exactly what would be sent, and says what it can't answer", async () => {
    const sara = await signedIn();
    await seed(sara.userId);
    const preview = async (p: unknown) => (await body(await api.previewSurveyAnswers(req("POST", "/api/surveys/preview", { cookie: sara.cookie, body: { prefs: p } }), deps, {}))).surveys;
    const [course, teacher] = [...(await preview(prefs()))].sort((a: { kind: string }, b: { kind: string }) => a.kind.localeCompare(b.kind));
    expect(teacher.lines[0]).toMatchObject({ number: 1, answer: "Agree", source: "preset" });
    expect(course.lines.find((l: { number: number }) => l.number === 5)).toMatchObject({ answer: "61-80%", source: "attendance" }); // 75% in Linear Algebra
    expect(course.unanswerable).toEqual([]);
    const withoutAbout = await preview(prefs({ about: null }));
    expect(withoutAbout.find((s: { kind: string }) => s.kind === "Course evaluation").unanswerable).toHaveLength(5);
    expect(await body(await api.previewSurveyAnswers(req("POST", "/api/surveys/preview", { cookie: sara.cookie, body: { prefs: { ...prefs(), attendance: "always" } } }), deps, {}))).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it("'Fill them for me' needs an explicit confirm; saving it brings their next check forward and restarts a stopped fill", async () => {
    const sara = await signedIn();
    await seed(sara.userId);
    const save = (b: unknown, o: Opts = {}) => api.saveSurveys(req("PUT", "/api/surveys", { cookie: sara.cookie, body: b, ...o }), deps, {});

    const unconfirmed = await save({ mode: "auto", prefs: prefs() });
    expect(unconfirmed.status).toBe(400);
    expect((await body(unconfirmed)).error.message).toBe("Check the answers and confirm first.");

    expect((await save({ mode: "auto", prefs: prefs({ base: { preset: "mixed_positive" } }), confirm: true })).status).toBe(200);
    const [row] = await handle.db.select().from(schema.surveyPrefs);
    expect(row).toMatchObject({ mode: "auto", confirmedAt: clock, stoppedReason: null });
    expect((row!.prefs as { base: { preset: string } }).base.preset).toBe("mixed_positive");
    expect((await handle.db.select().from(schema.portalAccounts))[0]!.nextCheckAt).toEqual(clock);

    await handle.db.update(schema.surveyPrefs).set({ stoppedReason: "not_accepted" });
    advance(MIN);
    expect((await save({ mode: "auto", prefs: prefs(), confirm: true })).status).toBe(200);
    expect((await handle.db.select().from(schema.surveyPrefs))[0]).toMatchObject({ stoppedReason: null, confirmedAt: clock });

    // Back to "I'll fill them myself": the answers are kept for next time, filling is off.
    expect((await save({ mode: "manual" })).status).toBe(200);
    const [manual] = await handle.db.select().from(schema.surveyPrefs);
    expect(manual).toMatchObject({ mode: "manual", confirmedAt: null });
    expect((manual!.prefs as { about: unknown }).about).toEqual(ABOUT);
  });

  it("refuses bad answers, oversized requests and other sites", async () => {
    const sara = await signedIn();
    const save = (b: unknown, o: Opts = {}) => api.saveSurveys(req("PUT", "/api/surveys", { cookie: sara.cookie, body: b, ...o }), deps, {});
    expect((await save({ mode: "auto", prefs: prefs({ about: { ...ABOUT, gender: "Other" } }), confirm: true })).status).toBe(400);
    expect((await save({ mode: "auto", prefs: prefs({ base: { preset: "agree", comments: { x: "a".repeat(1001) } } }), confirm: true })).status).toBe(400);
    expect((await save({ mode: "auto", prefs: prefs({ base: { preset: "agree", comments: { x: "a".repeat(60_000) } } }), confirm: true })).status).toBe(413);
    expect((await save({ mode: "manual" }, { origin: "https://evil.test" })).status).toBe(403);
    expect(await handle.db.select().from(schema.surveyPrefs)).toEqual([]);
  });

  it("survey alerts open the surveys screen", () => {
    expect(alertAction("survey_needs_you")?.href).toBe("/surveys");
    expect(alertAction("surveys_filled")?.href).toBe("/surveys");
  });
});
