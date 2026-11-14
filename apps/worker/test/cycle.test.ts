import { schema, type DbHandle } from "@bahria-alerts/db";
import { createTestDb } from "@bahria-alerts/db/testing";
import { PortalError, type CmsAttendanceRow, type CmsResultRow, type LmsAssignment, type LmsLectureNote, type PortalErrorCode } from "@bahria-alerts/portal-client";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCycle, STATE, type CycleDeps, type Portal } from "../src/cycle.js";
import { silentLogger } from "../src/logger.js";
import type { Email, Mailer } from "../src/notifier/mailer.js";
import { ensureOwner, getState, setState } from "../src/store.js";

/*
 * The whole worker against a scripted fake portal and a real Postgres engine (PGlite, in memory).
 */

const HOUR = 3_600_000;
const DSA = "MTUxNzQ1";
const COAL = "MTUxNzQ4";

const assignment = (number: string, title: string, deadlineIso: string | null, over: Partial<LmsAssignment> = {}): LmsAssignment => ({
  key: `${number}::${title.toLowerCase()}#1`, number, title, fileName: `${title}.docx`, solutionFileName: null,
  deadline: deadlineIso ? { iso: deadlineIso, raw: deadlineIso } : null,
  originalDeadline: deadlineIso ? { iso: deadlineIso, raw: deadlineIso } : null,
  extension: null, actionText: "Submit", personal: { submitted: false, marks: null }, ...over,
});

class FakePortal implements Portal {
  assignments: Record<string, LmsAssignment[]> = { [DSA]: [], [COAL]: [] };
  lectures: Record<string, LmsLectureNote[]> = {};
  attendance: CmsAttendanceRow[] = [];
  results: CmsResultRow[] = [];
  /** method name (optionally "method:courseId") -> error codes to throw, one per call. */
  failures: Record<string, PortalErrorCode[]> = {};
  calls: string[] = [];

  private hit(method: string, course?: string) {
    this.calls.push(course ? `${method}:${course}` : method);
    for (const key of [course ? `${method}:${course}` : "", method]) {
      const code = key ? this.failures[key]?.shift() : undefined;
      if (code) throw new PortalError(code, `fake ${code}`);
    }
  }
  count = (method: string) => this.calls.filter((c) => c === method || c.startsWith(`${method}:`)).length;

  async signIn() { this.hit("signIn"); }
  async openLms() { this.hit("openLms"); }
  async getLmsContext() {
    this.hit("getLmsContext");
    return {
      semesters: [{ code: "20263", year: 2026, term: "Fall" as const, label: "Fall-2026", encodedId: "MjAyNjM%3D", selected: true }],
      courses: [
        { encodedId: DSA, offeredCourseId: "151745", title: "Data Structures & Algorithm", selected: false },
        { encodedId: COAL, offeredCourseId: "151748", title: "COAL Lab", selected: false },
      ],
    };
  }
  async getAssignments(_s: string, c: string) { this.hit("getAssignments", c); return this.assignments[c] ?? []; }
  async getLectureNotes(_s: string, c: string) { this.hit("getLectureNotes", c); return this.lectures[c] ?? []; }
  async getQuizzes(_s: string, c: string) { this.hit("getQuizzes", c); return []; }
  async getAnnouncements(_s: string, c: string) { this.hit("getAnnouncements", c); return []; }
  async getAttendance() { this.hit("getAttendance"); return this.attendance; }
  async getResults() { this.hit("getResults"); return this.results; }
}

class FakeMailer implements Mailer {
  sent: Email[] = [];
  failNext = 0;
  async send(email: Email) {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("provider down");
    }
    this.sent.push(email);
  }
  take() { const out = this.sent; this.sent = []; return out; }
}

let handle: DbHandle;
let portal: FakePortal;
let mailer: FakeMailer;
let clock: Date;
let deps: CycleDeps;

const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };
const cycle = () => runCycle(deps);
const itemRows = () => handle.db.select().from(schema.items);

beforeEach(async () => {
  handle = await createTestDb();
  portal = new FakePortal();
  mailer = new FakeMailer();
  clock = new Date("2026-11-15T10:00:00+05:00");
  const owner = await ensureOwner(handle.db, "Owner@Example.com", "Owner");
  deps = {
    db: handle.db, createPortal: () => portal, credentials: { enrollment: "02-000000-000", password: "pw" },
    owner, mailer, log: silentLogger, now: () => clock, attendanceWarnBelow: 75,
  };
  portal.assignments[DSA] = [assignment("1", "Searching", "2026-10-18T00:00:00+05:00"), assignment("2", "Sorting", "2026-11-30T23:55:00+05:00")];
  portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-28T23:55:00+05:00")];
});

afterEach(async () => {
  await handle.close();
});

describe("baseline and change detection", () => {
  it("first run saves everything and sends nothing", async () => {
    const r = await cycle();
    expect(r.status).toBe("ok");
    expect(await itemRows()).toHaveLength(3);
    expect(mailer.sent).toEqual([]);
  });

  it("a new assignment produces exactly one email, once", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));

    await cycle();
    const [mail] = mailer.take();
    expect(mail!.to).toBe("owner@example.com");
    expect(mail!.subject).toBe("📝 New assignment: COAL Lab, Lab 10");
    expect(mail!.text).toContain("Due Sun 22 Nov, 11:55 pm (in 8 days)");

    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });

  it("several changes in one cycle arrive as one email", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    portal.assignments[DSA]![1] = assignment("2", "Sorting", "2026-12-05T23:55:00+05:00", { extension: { label: "Extended only for missing", missingOnly: true } });
    await cycle();

    const mails = mailer.take();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("Deadline changed · Data Structures & Algorithm");
    expect(mails[0]!.text).toContain("Now due Sat 5 Dec, 11:55 pm (in 21 days). Was Mon 30 Nov, 11:55 pm. Extended only for students who have not submitted.");
    expect(mails[0]!.text).toContain("New assignment · COAL Lab");
  });

  it("removes an assignment only after two misses, and says so once", async () => {
    await cycle();
    portal.assignments[COAL] = [];
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
    advance(HOUR / 2);
    await cycle();
    expect(mailer.take()[0]!.subject).toContain("Assignment removed from the LMS");
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });

  it("escapes teacher-written text in the HTML email", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.assignments[COAL]!.push(assignment("10", `<img src=x onerror=alert(1)>`, "2026-11-22T23:55:00+05:00"));
    await cycle();
    const html = mailer.take()[0]!.html;
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("reads lecture notes at most every 6 hours, but assignments every cycle", async () => {
    await cycle();
    advance(HOUR / 2);
    await cycle();
    expect(portal.count("getAssignments")).toBe(4);
    expect(portal.count("getLectureNotes")).toBe(2);
    advance(6 * HOUR);
    await cycle();
    expect(portal.count("getLectureNotes")).toBe(4);
  });
});

describe("when things go wrong", () => {
  it("portal down: nothing changes and nothing is sent", async () => {
    await cycle();
    portal.failures.signIn = ["PORTAL_UNAVAILABLE"];
    portal.assignments[COAL] = [];
    advance(HOUR / 2);
    const r = await cycle();
    expect(r).toMatchObject({ status: "failed", errorCode: "PORTAL_UNAVAILABLE" });
    expect(mailer.sent).toEqual([]);
    expect((await itemRows()).every((i) => i.missingCount === 0)).toBe(true);
  });

  it("portal dies mid-cycle: earlier courses are saved, the rest untouched, cycle marked failed", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.assignments[DSA]!.push(assignment("3", "Stacks", "2026-11-25T23:55:00+05:00"));
    portal.failures[`getAssignments:${COAL}`] = ["PORTAL_UNAVAILABLE"];
    const r = await cycle();
    expect(r.status).toBe("failed");
    expect(mailer.take()).toHaveLength(1); // the DSA alert was already safely recorded
    advance(HOUR / 2);
    expect((await cycle()).status).toBe("ok");
    expect(mailer.sent).toEqual([]);
  });

  it("layout change on one page: admin is told once, other courses still work", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.failures[`getAssignments:${DSA}`] = ["LAYOUT_CHANGED", "LAYOUT_CHANGED"];
    portal.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));

    const r = await cycle();
    expect(r.status).toBe("partial");
    const mails = mailer.take();
    expect(mails.map((m) => m.subject)).toEqual(["⚠️ Bahria Alerts: a portal page changed", "📝 New assignment: COAL Lab, Lab 10"]);

    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]); // admin alert is throttled
  });

  it("wrong password twice: checks pause, admin is told, no further sign-in attempts", async () => {
    portal.failures.signIn = ["LOGIN_FAILED", "LOGIN_FAILED"];
    expect((await cycle()).errorCode).toBe("LOGIN_FAILED");
    expect(mailer.sent).toEqual([]);
    await cycle();
    expect(mailer.take()[0]!.subject).toBe("⚠️ Bahria Alerts can't sign in to the CMS");
    expect(await getState(handle.db, STATE.paused)).toBe(true);

    const r = await cycle();
    expect(r.status).toBe("skipped");
    expect(portal.count("signIn")).toBe(2);

    await setState(handle.db, STATE.paused, false, clock);
    expect((await cycle()).status).toBe("ok");
  });

  it("one failed sign-in followed by success resets the counter", async () => {
    portal.failures.signIn = ["LOGIN_FAILED"];
    await cycle();
    await cycle();
    expect(await getState(handle.db, STATE.loginFailures)).toBe(0);
  });

  it("survey lock: one notice, LMS checks pause, then resume quietly", async () => {
    await cycle();
    portal.failures.openLms = ["SURVEY_LOCK", "SURVEY_LOCK"];
    advance(HOUR / 2);
    const r = await cycle();
    expect(r.status).toBe("partial");
    expect(mailer.take()[0]!.subject).toContain("Teacher surveys are open");
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
    expect((await itemRows()).every((i) => i.missingCount === 0)).toBe(true);

    advance(HOUR / 2);
    expect((await cycle()).status).toBe("ok");
    expect(await getState(handle.db, STATE.surveyLock)).toBe(false);
    expect(mailer.sent).toEqual([]);
  });

  it("session expires mid-cycle: signs in again once and carries on", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.failures[`getAssignments:${COAL}`] = ["SESSION_EXPIRED"];
    const r = await cycle();
    expect(r.status).toBe("ok");
    expect(portal.count("signIn")).toBe(3);
  });

  it("email provider down: the alert is kept and sent once when it recovers", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    mailer.failNext = 1;
    const r = await cycle();
    expect(r.stats).toMatchObject({ emailsSent: 0, emailsFailed: 1 });

    advance(HOUR / 2);
    await cycle();
    expect(mailer.take()).toHaveLength(1);
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });
});

describe("reminders", () => {
  const addClassmate = () => handle.db.insert(schema.users).values({ email: "classmate@example.com" });

  it("sends a 24-hour and a 3-hour reminder, each once", async () => {
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")]; // 26 h away
    await cycle();
    expect(mailer.sent).toEqual([]);

    advance(7 * HOUR); // 19 h left
    await cycle();
    expect(mailer.take().map((m) => m.subject)).toEqual(["⏰ Due within 24 hours: COAL Lab, Lab 09"]);
    advance(HOUR);
    await cycle();
    expect(mailer.sent).toEqual([]);

    advance(16 * HOUR); // 2 h left
    await cycle();
    const [mail] = mailer.take();
    expect(mail!.subject).toBe("🚨 Due in 2 hours: COAL Lab, Lab 09");
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });

  it("still reminds when the portal is down", async () => {
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(7 * HOUR);
    portal.failures.signIn = ["PORTAL_UNAVAILABLE"];
    const r = await cycle();
    expect(r.status).toBe("failed");
    expect(mailer.take()).toHaveLength(1);
  });

  it("does not remind the owner about something they submitted, but still reminds classmates", async () => {
    await addClassmate();
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00", { personal: { submitted: true, marks: null } })];
    await cycle();
    advance(7 * HOUR);
    await cycle();
    expect(mailer.take().map((m) => m.to)).toEqual(["classmate@example.com"]);
  });

  it("an extended deadline gets fresh reminders", async () => {
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(7 * HOUR);
    await cycle();
    mailer.take();
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-18T12:00:00+05:00")];
    advance(HOUR);
    await cycle(); // deadline-changed alert
    expect(mailer.take()[0]!.subject).toContain("Deadline changed");
    advance(47 * HOUR); // 19 h before the new deadline
    await cycle();
    expect(mailer.take()[0]!.subject).toContain("Due within 24 hours");
  });
});

describe("personal alerts", () => {
  const att = (present: number, absent: number, pct: number): CmsAttendanceRow => ({
    courseCode: "GSC 121", courseTitle: "Linear Algebra", classSection: "BS (AI)-3 (A)", presentHours: present, absentHours: absent, totalHours: present + absent, percentage: pct,
  });
  const res = (grade: string | null): CmsResultRow => ({ tableIndex: 2, courseCode: "GSC 121", courseTitle: "Linear Algebra", creditHours: 3, grade, gradePoints: null });

  it("attendance and results go to the owner only, with a low-attendance warning", async () => {
    await handle.db.insert(schema.users).values({ email: "classmate@example.com" });
    portal.attendance = [att(22, 8, 73.33)];
    portal.results = [res(null)];
    await cycle();
    expect(mailer.sent).toEqual([]);

    advance(HOUR / 2);
    portal.attendance = [att(22, 11, 66.67)];
    portal.results = [res("B+")];
    await cycle();

    const mails = mailer.take();
    expect(mails.map((m) => m.to)).toEqual(["owner@example.com"]);
    expect(mails[0]!.text).toContain("❌ Marked absent · Linear Algebra");
    expect(mails[0]!.text).toContain("Now 22 h of 33 h (66.67%). ⚠️ Below 75%.");
    expect(mails[0]!.text).toContain("🎓 Result posted · Linear Algebra");
    expect(mails[0]!.text).toContain("Grade: B+");
  });

  it("a broken attendance page does not stop LMS checks", async () => {
    await cycle();
    advance(HOUR / 2);
    portal.failures.getAttendance = ["LAYOUT_CHANGED"];
    portal.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    const r = await cycle();
    expect(r.status).toBe("partial");
    expect(mailer.take().some((m) => m.subject.includes("New assignment"))).toBe(true);
  });
});

describe("bookkeeping", () => {
  it("records every run", async () => {
    await cycle();
    portal.failures.signIn = ["PORTAL_UNAVAILABLE"];
    await cycle();
    const runs = await handle.db.select().from(schema.checkRuns);
    expect(runs.map((r) => r.status).sort()).toEqual(["failed", "ok"]);
    expect(runs.every((r) => r.finishedAt !== null)).toBe(true);
  });

  it("stores no personal data in shared item rows", async () => {
    portal.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-28T23:55:00+05:00", { personal: { submitted: true, marks: "9.500" } })];
    await cycle();
    const [row] = await handle.db.select().from(schema.items).where(eq(schema.items.title, "Lab 09"));
    expect(JSON.stringify(row!.data)).not.toContain("9.500");
    expect(JSON.stringify(row!.data)).not.toContain("submitted");
  });
});
