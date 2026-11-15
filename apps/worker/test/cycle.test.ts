import { schema, type DbHandle } from "@bahria-alerts/db";
import { createTestDb } from "@bahria-alerts/db/testing";
import {
  PortalError, type CmsAttendanceRow, type CmsCredentials, type CmsResultRow, type LmsAssignment, type LmsLectureNote, type PortalErrorCode,
} from "@bahria-alerts/portal-client";
import { generateVaultKeys, seal } from "@bahria-alerts/vault";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCycle, type CycleDeps, type Portal } from "../src/cycle.js";
import { silentLogger } from "../src/logger.js";
import type { Email, Mailer } from "../src/notifier/mailer.js";
import { ensureOwner, normaliseEnrollment, updateAccount } from "../src/store.js";

/*
 * The whole worker against a scripted fake portal with several students and a real Postgres
 * engine (PGlite, in memory).
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DSA = "MTUxNzQ1";
const COAL = "MTUxNzQ4";
const PHY = "MTUyMDAx";
const OWNER = "02-000000-000";
const SARA = "02-000000-111";
const ALI = "02-000000-222";
const ZAIN = "02-000000-333";

const keys = generateVaultKeys();

const assignment = (number: string, title: string, deadlineIso: string | null, over: Partial<LmsAssignment> = {}): LmsAssignment => ({
  key: `${number}::${title.toLowerCase()}#1`, number, title, fileName: `${title}.docx`, solutionFileName: null,
  deadline: deadlineIso ? { iso: deadlineIso, raw: deadlineIso } : null,
  originalDeadline: deadlineIso ? { iso: deadlineIso, raw: deadlineIso } : null,
  extension: null, actionText: "Submit", personal: { submitted: false, marks: null }, ...over,
});
const keyOf = (number: string, title: string) => `${number}::${title.toLowerCase()}#1`;

interface FakeStudent {
  password: string;
  courses: string[];
  attendance: CmsAttendanceRow[];
  results: CmsResultRow[];
  /** Assignment keys this student has submitted. */
  submitted: Set<string>;
}

/** One fake portal shared by every session: class pages per course, personal pages per student. */
class FakeWorld {
  courses: Record<string, { offeredCourseId: string; title: string }> = {
    [DSA]: { offeredCourseId: "151745", title: "Data Structures & Algorithm" },
    [COAL]: { offeredCourseId: "151748", title: "COAL Lab" },
    [PHY]: { offeredCourseId: "152001", title: "Applied Physics (B)" },
  };
  students: Record<string, FakeStudent> = {};
  assignments: Record<string, LmsAssignment[]> = { [DSA]: [], [COAL]: [], [PHY]: [] };
  lectures: Record<string, LmsLectureNote[]> = {};
  /**
   * Error codes to throw, one per call. Keys, most specific first:
   * "ENROLLMENT|method:course", "ENROLLMENT|method", "method:course", "method".
   */
  failures: Record<string, PortalErrorCode[]> = {};
  calls: string[] = [];

  student(enrollment: string, over: Partial<FakeStudent> = {}): FakeStudent {
    const s: FakeStudent = { password: "pw", courses: [DSA, COAL], attendance: [], results: [], submitted: new Set(), ...over };
    this.students[normaliseEnrollment(enrollment)] = s;
    return s;
  }

  hit(enrollment: string, method: string, course?: string) {
    this.calls.push(`${enrollment}|${method}${course ? `:${course}` : ""}`);
    const keys = [course ? `${enrollment}|${method}:${course}` : "", `${enrollment}|${method}`, course ? `${method}:${course}` : "", method];
    for (const key of keys) {
      const code = key ? this.failures[key]?.shift() : undefined;
      if (code) throw new PortalError(code, `fake ${code}`);
    }
  }

  count(method: string, enrollment?: string) {
    return this.calls.filter((c) => {
      const [who, what] = c.split("|") as [string, string];
      return (!enrollment || who === normaliseEnrollment(enrollment)) && (what === method || what.startsWith(`${method}:`));
    }).length;
  }
}

class FakeSession implements Portal {
  private who = "?";
  constructor(private readonly world: FakeWorld) {}

  private me(): FakeStudent {
    const s = this.world.students[this.who];
    if (!s) throw new PortalError("SESSION_EXPIRED", "not signed in");
    return s;
  }
  private course(c: string) {
    if (!this.me().courses.includes(c)) throw new PortalError("LAYOUT_CHANGED", "The LMS did not open the requested course");
  }

  async signIn(creds: CmsCredentials) {
    const who = normaliseEnrollment(creds.enrollment);
    this.world.hit(who, "signIn");
    const s = this.world.students[who];
    if (!s || s.password !== creds.password) throw new PortalError("LOGIN_FAILED", "The CMS rejected the sign-in");
    this.who = who;
  }
  async openLms() { this.world.hit(this.who, "openLms"); }
  async getLmsContext() {
    this.world.hit(this.who, "getLmsContext");
    return {
      semesters: [{ code: "20263", year: 2026, term: "Fall" as const, label: "Fall-2026", encodedId: "MjAyNjM%3D", selected: true }],
      courses: this.me().courses.map((encodedId) => ({ encodedId, ...this.world.courses[encodedId]!, selected: false })),
    };
  }
  async getAssignments(_s: string, c: string) {
    this.world.hit(this.who, "getAssignments", c);
    this.course(c);
    const mine = this.me().submitted;
    return (this.world.assignments[c] ?? []).map((a) => ({ ...a, personal: { submitted: mine.has(a.key), marks: null } }));
  }
  async getLectureNotes(_s: string, c: string) { this.world.hit(this.who, "getLectureNotes", c); this.course(c); return this.world.lectures[c] ?? []; }
  async getQuizzes(_s: string, c: string) { this.world.hit(this.who, "getQuizzes", c); this.course(c); return []; }
  async getAnnouncements(_s: string, c: string) { this.world.hit(this.who, "getAnnouncements", c); this.course(c); return []; }
  async getAttendance() { this.world.hit(this.who, "getAttendance"); return this.me().attendance; }
  async getResults() { this.world.hit(this.who, "getResults"); return this.me().results; }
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
let world: FakeWorld;
let mailer: FakeMailer;
let clock: Date;
let deps: CycleDeps;

const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };
const cycle = () => runCycle(deps);
const itemRows = () => handle.db.select().from(schema.items);
const account = async (enrollment: string) => (await handle.db.select().from(schema.portalAccounts).where(eq(schema.portalAccounts.enrollment, normaliseEnrollment(enrollment))))[0]!;
const recipients = (mails: Email[]) => mails.map((m) => m.to).sort();

/** A classmate who signed up on the web app: their password is sealed with the vault public key. */
async function addStudent(enrollment: string, email: string, password = "pw", sealFor = enrollment): Promise<string> {
  const [user] = await handle.db.insert(schema.users).values({ email }).returning();
  await handle.db.insert(schema.portalAccounts).values({
    userId: user!.id, enrollment: normaliseEnrollment(enrollment), sealedPassword: seal(keys.publicKey, password, normaliseEnrollment(sealFor)), nextCheckAt: clock,
  });
  return user!.id;
}

beforeEach(async () => {
  handle = await createTestDb();
  world = new FakeWorld();
  mailer = new FakeMailer();
  clock = new Date("2026-11-15T10:00:00+05:00");
  world.student(OWNER);
  const owner = await ensureOwner(handle.db, { email: "Owner@Example.com", name: "Owner", enrollment: OWNER }, clock);
  deps = {
    db: handle.db, createPortal: () => new FakeSession(world), owner, ownerPassword: "pw", vaultKeys: [keys.privateKey],
    mailer, log: silentLogger, now: () => clock, attendanceWarnBelow: 75,
  };
  world.assignments[DSA] = [assignment("1", "Searching", "2026-10-18T00:00:00+05:00"), assignment("2", "Sorting", "2026-11-30T23:55:00+05:00")];
  world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-28T23:55:00+05:00")];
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
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));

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
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    world.assignments[DSA]![1] = assignment("2", "Sorting", "2026-12-05T23:55:00+05:00", { extension: { label: "Extended only for missing", missingOnly: true } });
    await cycle();

    const mails = mailer.take();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("Deadline changed · Data Structures & Algorithm");
    expect(mails[0]!.text).toContain("Now due Sat 5 Dec, 11:55 pm (in 21 days). Was Mon 30 Nov, 11:55 pm. Extended only for students who have not submitted.");
    expect(mails[0]!.text).toContain("New assignment · COAL Lab");
  });

  it("removes an assignment only after two misses, and says so once", async () => {
    await cycle();
    world.assignments[COAL] = [];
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
    world.assignments[COAL]!.push(assignment("10", `<img src=x onerror=alert(1)>`, "2026-11-22T23:55:00+05:00"));
    await cycle();
    const html = mailer.take()[0]!.html;
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("reads lecture notes at most every 6 hours, but assignments every cycle", async () => {
    await cycle();
    advance(HOUR / 2);
    await cycle();
    expect(world.count("getAssignments")).toBe(4);
    expect(world.count("getLectureNotes")).toBe(2);
    advance(6 * HOUR);
    await cycle();
    expect(world.count("getLectureNotes")).toBe(4);
  });
});

describe("classmates", () => {
  it("one account reads the class pages; classmates only sign in for their own check", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    await cycle();
    advance(HOUR / 2);
    await cycle();
    expect(world.count("signIn", OWNER)).toBe(2);
    expect(world.count("signIn", SARA)).toBe(1); // her personal check is next due in 2 hours
    expect(world.count("getAssignments", SARA)).toBe(0); // the owner carried both courses
  });

  it("a class alert reaches everyone taking the course", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    await cycle();
    advance(HOUR / 2);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    await cycle();
    expect(recipients(mailer.take())).toEqual(["owner@example.com", "sara@example.com"]);
  });

  it("each student's attendance and results go to them only", async () => {
    await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA);
    const att = (present: number, absent: number, pct: number): CmsAttendanceRow => ({
      courseCode: "GSC 121", courseTitle: "Linear Algebra", classSection: "BS (AI)-3 (A)", presentHours: present, absentHours: absent, totalHours: present + absent, percentage: pct,
    });
    sara.attendance = [att(22, 8, 73.33)];
    world.students[OWNER]!.attendance = [att(30, 0, 100)];
    await cycle();

    advance(2 * HOUR);
    sara.attendance = [att(22, 11, 66.67)];
    await cycle();
    const mails = mailer.take();
    expect(recipients(mails)).toEqual(["sara@example.com"]);
    expect(mails[0]!.text).toContain("❌ Marked absent · Linear Algebra");
    expect(mails[0]!.text).toContain("Now 22 h of 33 h (66.67%). ⚠️ Below 75%.");
  });

  it("reminders skip whoever already submitted, as their own LMS shows it", async () => {
    await addStudent(SARA, "sara@example.com");
    await addStudent(ALI, "ali@example.com");
    world.student(SARA);
    world.student(ALI).submitted.add(keyOf("9", "Lab 09"));
    world.students[OWNER]!.submitted.add(keyOf("9", "Lab 09"));
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")]; // 26 h away
    await cycle();
    advance(7 * HOUR); // 19 h left
    await cycle();
    expect(recipients(mailer.take())).toEqual(["sara@example.com"]);
  });

  it("near a deadline students are re-checked every cycle, so a fresh submission stops the 3-hour reminder", async () => {
    await addStudent(SARA, "sara@example.com");
    await addStudent(ALI, "ali@example.com");
    const sara = world.student(SARA);
    world.student(ALI);
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(19 * HOUR); // 7 h left: 24-hour reminder to everyone
    await cycle();
    expect(recipients(mailer.take())).toEqual(["ali@example.com", "owner@example.com", "sara@example.com"]);

    advance(210 * MIN); // 3.5 h left: inside the 4-hour crunch window, though her 2-hour check isn't due
    sara.submitted.add(keyOf("9", "Lab 09"));
    const before = world.count("getAssignments", SARA);
    await cycle();
    expect(world.count("getAssignments", SARA)).toBe(before + 1);
    advance(HOUR); // 2.5 h left: 3-hour reminder
    await cycle();
    expect(recipients(mailer.take())).toEqual(["ali@example.com", "owner@example.com"]);
  });

  it("a student from another section gets their course read silently first, then alerts for it", async () => {
    await addStudent(ZAIN, "zain@example.com");
    world.student(ZAIN, { courses: [DSA, PHY] });
    world.assignments[PHY] = [assignment("1", "Vectors", "2026-11-25T23:55:00+05:00")];
    await cycle();
    expect(mailer.sent).toEqual([]);
    expect(world.count("getAssignments", ZAIN)).toBe(1); // only PHY: the owner carried DSA

    advance(HOUR / 2);
    world.assignments[PHY]!.push(assignment("2", "Motion", "2026-11-27T23:55:00+05:00"));
    await cycle();
    expect(recipients(mailer.take())).toEqual(["zain@example.com"]);
  });

  it("dropping a course stops its alerts; muting one does too", async () => {
    const saraId = await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA);
    await addStudent(ALI, "ali@example.com");
    world.student(ALI);
    await cycle();
    await handle.db.update(schema.enrollments).set({ muted: true }).where(eq(schema.enrollments.userId, (await account(ALI)).userId));

    sara.courses = [DSA];
    advance(2 * HOUR); // Sara's next check sees her new course list
    await cycle();
    expect((await handle.db.select().from(schema.enrollments).where(eq(schema.enrollments.userId, saraId))).length).toBe(1);

    advance(HOUR / 2);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    await cycle();
    expect(recipients(mailer.take())).toEqual(["owner@example.com"]);
  });
});

describe("one student's problem stays theirs", () => {
  it("owner's password rejected: a classmate reads the class pages instead, and alerts still go out", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    await cycle();
    world.students[OWNER]!.password = "changed";
    advance(HOUR / 2);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    const r = await cycle();
    expect(r.stats.problems).toContain("LOGIN_FAILED@owner");
    expect(world.count("getAssignments", SARA)).toBe(2);
    expect(recipients(mailer.take())).toEqual(["owner@example.com", "sara@example.com"]);
  });

  it("owner: wrong password twice pauses the account, emails the admin, and never tries again", async () => {
    world.students[OWNER]!.password = "changed";
    expect((await cycle()).stats.problems).toContain("LOGIN_FAILED@owner");
    expect(mailer.sent).toEqual([]);
    await cycle();
    expect(mailer.take().map((m) => m.subject)).toEqual(["⚠️ Bahria Alerts can't sign in to your CMS account"]);
    expect((await account(OWNER)).status).toBe("wrong_password");

    expect((await cycle()).status).toBe("skipped");
    expect(world.count("signIn", OWNER)).toBe(2);

    world.students[OWNER]!.password = "pw";
    await updateAccount(handle.db, deps.owner.id, { status: "active", loginFailures: 0 }, clock); // pnpm resume
    expect((await cycle()).status).toBe("ok");
  });

  it("one failed sign-in followed by success resets the counter", async () => {
    world.failures[`${OWNER}|signIn`] = ["LOGIN_FAILED"];
    await cycle();
    await cycle();
    expect((await account(OWNER)).loginFailures).toBe(0);
  });

  it("a classmate's changed password pauses only them, and they are told once", async () => {
    await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA);
    sara.password = "changed-on-cms";
    await cycle();
    advance(HOUR / 2);
    await cycle(); // second rejection
    const mails = mailer.take();
    expect(recipients(mails)).toEqual(["sara@example.com"]);
    expect(mails[0]!.subject).toContain("Your CMS password was rejected");
    expect((await account(SARA)).status).toBe("wrong_password");

    advance(3 * HOUR);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    await cycle();
    expect(world.count("signIn", SARA)).toBe(2); // never a third attempt
    expect(recipients(mailer.take())).toEqual(["owner@example.com"]); // her enrollments were never learned
  });

  it("a sealed password copied onto another student's row is refused, and that student is asked to sign in", async () => {
    await addStudent(SARA, "sara@example.com", "pw", ALI);
    world.student(SARA);
    await cycle();
    expect(world.count("signIn", SARA)).toBe(0);
    expect((await account(SARA)).status).toBe("needs_signin");
    expect(mailer.take().map((m) => m.subject)).toEqual(["🔑 Please sign in again: Sign in to Bahria Alerts again to resume your personal alerts"]);
  });

  it("a missing vault key is our problem: nobody is paused, the admin is told", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    deps.vaultKeys = [];
    const r = await cycle();
    expect(r.stats.problems).toContain(`VAULT_KEY@acct:${(await account(SARA)).userId.slice(0, 8)}`);
    expect((await account(SARA)).status).toBe("active");
    expect(mailer.take().map((m) => m.subject)).toEqual(["⚠️ Bahria Alerts can't open stored passwords"]);
  });

  it("survey lock for one student: they are told once, the owner keeps carrying the class", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    world.failures[`${SARA}|openLms`] = ["SURVEY_LOCK", "SURVEY_LOCK"];
    await cycle();
    expect(recipients(mailer.take())).toEqual(["sara@example.com"]);
    expect((await account(SARA)).surveyLockedAt).not.toBeNull();

    advance(2 * HOUR);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    await cycle();
    const mails = mailer.take();
    expect(mails.every((m) => !m.subject.includes("Teacher surveys"))).toBe(true);
    expect(recipients(mails)).toEqual(["owner@example.com"]); // Sara's courses aren't known until her LMS opens

    advance(2 * HOUR);
    await cycle();
    expect((await account(SARA)).surveyLockedAt).toBeNull();
    expect(mailer.sent).toEqual([]);
  });
});

describe("when the portal goes wrong", () => {
  it("portal down: nothing changes and nothing is sent", async () => {
    await cycle();
    world.failures.signIn = ["PORTAL_UNAVAILABLE"];
    world.assignments[COAL] = [];
    advance(HOUR / 2);
    const r = await cycle();
    expect(r).toMatchObject({ status: "failed", errorCode: "PORTAL_UNAVAILABLE" });
    expect(mailer.sent).toEqual([]);
    expect((await itemRows()).every((i) => i.missingCount === 0)).toBe(true);
  });

  it("portal dies mid-cycle: earlier courses are saved, the rest untouched, cycle marked failed", async () => {
    await cycle();
    advance(HOUR / 2);
    world.assignments[DSA]!.push(assignment("3", "Stacks", "2026-11-25T23:55:00+05:00"));
    world.failures[`getAssignments:${COAL}`] = ["PORTAL_UNAVAILABLE"];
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
    world.failures[`getAssignments:${DSA}`] = ["LAYOUT_CHANGED", "LAYOUT_CHANGED"];
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));

    const r = await cycle();
    expect(r.status).toBe("partial");
    expect(mailer.take().map((m) => m.subject)).toEqual(["⚠️ Bahria Alerts: a portal page changed", "📝 New assignment: COAL Lab, Lab 10"]);

    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]); // admin alert is throttled
  });

  it("survey lock on the only account: one notice, nothing marked missing, quiet recovery", async () => {
    await cycle();
    world.failures.openLms = ["SURVEY_LOCK", "SURVEY_LOCK"];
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
    expect((await account(OWNER)).surveyLockedAt).toBeNull();
    expect(mailer.sent).toEqual([]);
  });

  it("session expires mid-cycle: signs in again once and carries on", async () => {
    await cycle();
    advance(HOUR / 2);
    world.failures[`getAssignments:${COAL}`] = ["SESSION_EXPIRED"];
    const r = await cycle();
    expect(r.status).toBe("ok");
    expect(world.count("signIn")).toBe(3);
  });

  it("a broken attendance page does not stop LMS checks", async () => {
    await cycle();
    advance(2 * HOUR);
    world.failures.getAttendance = ["LAYOUT_CHANGED"];
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
    const r = await cycle();
    expect(r.status).toBe("partial");
    expect(mailer.take().some((m) => m.subject.includes("New assignment"))).toBe(true);
  });

  it("email provider down: the alert is kept and sent once when it recovers", async () => {
    await cycle();
    advance(HOUR / 2);
    world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));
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

  it("running out of time defers visits to the next check instead of losing them", async () => {
    await addStudent(SARA, "sara@example.com");
    world.student(SARA);
    deps.budgetMs = -1;
    const r = await cycle();
    expect(r.stats.accounts).toBe(0);
    expect(r.stats.problems[0]).toMatch(/^TIME_BUDGET@/);
    delete deps.budgetMs;
    advance(HOUR / 2);
    expect((await cycle()).stats.accounts).toBe(2);
  });
});

describe("reminders", () => {
  it("sends a 24-hour and a 3-hour reminder, each once", async () => {
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")]; // 26 h away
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
    expect(mailer.take()[0]!.subject).toBe("🚨 Due in 2 hours: COAL Lab, Lab 09");
    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });

  it("still reminds when the portal is down", async () => {
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(7 * HOUR);
    world.failures.signIn = ["PORTAL_UNAVAILABLE"];
    const r = await cycle();
    expect(r.status).toBe("failed");
    expect(mailer.take()).toHaveLength(1);
  });

  it("an extended deadline gets fresh reminders", async () => {
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(7 * HOUR);
    await cycle();
    mailer.take();
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-18T12:00:00+05:00")];
    advance(HOUR);
    await cycle(); // deadline-changed alert
    expect(mailer.take()[0]!.subject).toContain("Deadline changed");
    advance(47 * HOUR); // 19 h before the new deadline
    await cycle();
    expect(mailer.take()[0]!.subject).toContain("Due within 24 hours");
  });
});

describe("privacy and bookkeeping", () => {
  it("records every run", async () => {
    await cycle();
    world.failures.signIn = ["PORTAL_UNAVAILABLE"];
    await cycle();
    const runs = await handle.db.select().from(schema.checkRuns);
    expect(runs.map((r) => r.status).sort()).toEqual(["failed", "ok"]);
    expect(runs.every((r) => r.finishedAt !== null)).toBe(true);
  });

  it("stores no personal data in shared item rows", async () => {
    world.students[OWNER]!.submitted.add(keyOf("9", "Lab 09"));
    await cycle();
    const [row] = await handle.db.select().from(schema.items).where(eq(schema.items.title, "Lab 09"));
    expect(JSON.stringify(row)).not.toContain("submitted");
    const [status] = await handle.db.select().from(schema.itemStatus).where(eq(schema.itemStatus.itemId, row!.id));
    expect(status).toMatchObject({ userId: deps.owner.id, submitted: true });
  });

  it("deleting a student removes every row about them", async () => {
    const saraId = await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA, { attendance: [{ courseCode: "GSC 121", courseTitle: "LA", classSection: "A", presentHours: 1, absentHours: 0, totalHours: 1, percentage: 100 }] });
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T09:00:00+05:00")]; // due within a day: her submission is read
    await cycle(); // enrollments, attendance snapshot and submission status exist now
    sara.password = "changed";
    advance(2 * HOUR);
    await cycle();
    advance(HOUR / 2);
    await cycle(); // paused: a personal event and its delivery exist now
    expect((await handle.db.select().from(schema.itemStatus).where(eq(schema.itemStatus.userId, saraId))).length).toBe(1);
    await handle.db.insert(schema.pushSubscriptions).values({ userId: saraId, endpoint: "https://push.example/1", p256dh: "k", auth: "a" });

    await handle.db.delete(schema.users).where(eq(schema.users.id, saraId));
    for (const table of [schema.portalAccounts, schema.enrollments, schema.itemStatus, schema.events, schema.deliveries, schema.pushSubscriptions, schema.attendanceSnapshots]) {
      const rows = await handle.db.select().from(table).where(eq((table as typeof schema.enrollments).userId, saraId));
      expect(rows).toEqual([]);
    }
  });

  it("logs and problems never contain enrollments or passwords", async () => {
    await addStudent(SARA, "sara@example.com", "Secret#123");
    world.student(SARA, { password: "different" });
    const r = await cycle();
    const text = JSON.stringify(r) + JSON.stringify(await handle.db.select().from(schema.checkRuns));
    expect(text).not.toContain(SARA);
    expect(text).not.toContain("Secret#123");
  });
});
