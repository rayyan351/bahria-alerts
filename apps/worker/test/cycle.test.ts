import { schema, type DbHandle } from "@bahria-alerts/db";
import { createTestDb } from "@bahria-alerts/db/testing";
import {
  buildSurveySubmission, parseSurveyForm, PortalError, surveyKey,
  type CmsAttendanceRow, type CmsCommunityServices, type CmsCredentials, type CmsExamSeating, type CmsResultRow, type CmsSurveyForm, type CmsSurveyListItem,
  type CmsTimetableClass, type LmsAssignment, type LmsLectureNote, type PortalErrorCode, type SurveyAnswers,
} from "@bahria-alerts/portal-client";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateVaultKeys, seal } from "@bahria-alerts/vault";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCycle, type CycleDeps, type Portal } from "../src/cycle.js";
import { silentLogger } from "../src/logger.js";
import type { Email, Mailer } from "../src/notifier/mailer.js";
import { PushFailure, type PushMessage, type Pusher, type PushTarget } from "../src/notifier/pusher.js";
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
  key: `${number}::${title.toLowerCase()}#1`, number, title, fileName: `${title}.docx`, solutionFileName: null, hasFile: true, hasSolution: false,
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
  /** GPA and CGPA per semester; the results above go in the current semester. */
  gpa: { label: string; gpa: number | null; cgpa: number | null }[];
  seating: CmsExamSeating;
  /** Their class times, as the CMS timetable shows them. */
  timetable: CmsTimetableClass[];
  community: CmsCommunityServices;
  /** Pending teacher surveys: while there are any, sign-in lands on them and the LMS won't open. */
  surveys: { item: CmsSurveyListItem; form: CmsSurveyForm }[];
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
  /** The LMS since 17 Nov 2026: dropdown ids are opaque, so the offered-course id isn't on the page. */
  opaque = false;
  /** The CMS answers a submitted survey without taking it. */
  refuseSurveys = false;
  /** Every survey sent: who, which, and the fields the form got. */
  posted: { who: string; key: string; fields: Record<string, string> }[] = [];

  student(enrollment: string, over: Partial<FakeStudent> = {}): FakeStudent {
    const s: FakeStudent = {
      password: "pw", courses: [DSA, COAL], attendance: [], results: [], gpa: [], seating: { state: "none" }, timetable: [], submitted: new Set(),
      community: { activities: [], totalHours: 0 }, surveys: [], ...over,
    };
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
    return { surveysPending: s.surveys.length > 0 };
  }
  async openLms() {
    this.world.hit(this.who, "openLms");
    if (this.me().surveys.length > 0) throw new PortalError("SURVEY_LOCK", "Teacher surveys must be filled before the LMS opens");
  }
  async getCommunityServices() { this.world.hit(this.who, "getCommunityServices"); return this.me().community; }
  async getSurveys() { this.world.hit(this.who, "getSurveys"); return this.me().surveys.map((s) => s.item); }
  async openSurvey(item: CmsSurveyListItem) {
    this.world.hit(this.who, "openSurvey");
    const s = this.me().surveys.find((x) => surveyKey(x.item) === surveyKey(item));
    if (!s) throw new PortalError("LAYOUT_CHANGED", "no such survey");
    return s.form;
  }
  async submitSurvey(item: CmsSurveyListItem, form: CmsSurveyForm, answers: SurveyAnswers) {
    this.world.hit(this.who, "submitSurvey");
    const fields = buildSurveySubmission(form, answers); // the real check: the form must take these answers
    this.world.posted.push({ who: this.who, key: surveyKey(item), fields });
    if (this.world.refuseSurveys) throw new PortalError("SURVEY_NOT_ACCEPTED", "The CMS did not confirm the survey");
    const me = this.me();
    me.surveys = me.surveys.filter((s) => surveyKey(s.item) !== surveyKey(item));
    return { remaining: me.surveys.length };
  }
  async getLmsContext() {
    this.world.hit(this.who, "getLmsContext");
    return {
      semesters: [{ code: "20263", year: 2026, term: "Fall" as const, label: "Fall-2026", encodedId: "MjAyNjM%3D", selected: true }],
      courses: this.me().courses.map((encodedId) => ({
        encodedId, ...this.world.courses[encodedId]!, ...(this.world.opaque ? { offeredCourseId: null } : {}), selected: false,
      })),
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
  async getResultSemesters() {
    this.world.hit(this.who, "getResults");
    const me = this.me();
    const past = me.gpa.slice(0, -1).map((g, position) => ({ position, ...g, summaryFound: true, courses: [] }));
    const current = me.gpa.at(-1) ?? { label: "Fall-2026", gpa: null, cgpa: null };
    return [...past, { position: past.length, ...current, summaryFound: true, courses: me.results }];
  }
  async getExamSeating() { this.world.hit(this.who, "getExamSeating"); return this.me().seating; }
  async getTimetable() { this.world.hit(this.who, "getTimetable"); return { semester: "Fall-2026", classes: this.me().timetable }; }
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

class FakePusher implements Pusher {
  sent: { endpoint: string; message: PushMessage }[] = [];
  /** endpoint -> failure kinds to throw, one per send. */
  failures: Record<string, PushFailure["kind"][]> = {};
  async send(target: PushTarget, message: PushMessage) {
    const kind = this.failures[target.endpoint]?.shift();
    if (kind) throw new PushFailure(kind, `fake ${kind}`, kind === "gone" ? 410 : kind === "retry" ? 503 : 403);
    this.sent.push({ endpoint: target.endpoint, message });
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
      courseCode: "GSC 121", courseTitle: "Linear Algebra", offeredCourseTitle: "Linear Algebra", creditHours: 3, classSection: "BS (AI)-3 (A)",
      presentHours: present, absentHours: absent, totalHours: present + absent, percentage: pct,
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
    // No timetable for her: 3 credit hours stand in, so 12 hours may be missed this semester.
    expect(mails[0]!.text).toContain("Missed 11 hours of the 12 hours allowed this semester. 1 hour left.");
  });

  it("the semester allowance comes from the student's timetable, read at most once a day", async () => {
    await addStudent(SARA, "sara@example.com");
    const la = (weekDay: number, hour: number): CmsTimetableClass => ({
      offeredCourseId: "156720", courseTitle: "Linear Algebra", className: "BS (AI)-3 (A)", weekDay, startMinute: hour * 60, minutes: 60, room: "E-307",
    });
    const row = (absent: number): CmsAttendanceRow => ({
      courseCode: "GSC 121", courseTitle: "Linear Algebra", offeredCourseTitle: "Linear Algebra", creditHours: 2, classSection: "BS (AI)-3 (A)",
      presentHours: 20, absentHours: absent, totalHours: 20 + absent, percentage: null,
    });
    // Mon 11:30-12:30 and 12:30-1:30 (one 2-hour class) and Thu 11:30-12:30: 3 hours a week, whatever the credits say.
    const sara = world.student(SARA, { attendance: [row(3)], timetable: [la(1, 11.5), la(1, 12.5), la(4, 11.5)] });
    await cycle();
    const snap = async () => (await handle.db.select().from(schema.attendanceSnapshots).where(eq(schema.attendanceSnapshots.courseCode, "GSC 121")))
      .find((r) => r.userId !== deps.owner.id)!;
    expect(await snap()).toMatchObject({ creditHours: 2, weeklyHours: 3, sessionHours: null, scheduleSource: "timetable" });
    expect(world.count("getTimetable", SARA)).toBe(1);

    advance(2 * HOUR);
    sara.attendance = [row(4)];
    await cycle();
    expect(world.count("getTimetable", SARA)).toBe(1); // not again the same day
    const [mail] = mailer.take().filter((m) => m.to === "sara@example.com");
    expect(mail!.text).toContain("Missed 4 hours of the 12 hours allowed this semester. 8 hours left.");

    advance(24 * HOUR);
    await cycle();
    expect(world.count("getTimetable", SARA)).toBe(2);
  });

  it("class times are kept for the Today screen, and attendance is checked again 15 minutes after a class ends", async () => {
    await addStudent(SARA, "sara@example.com");
    // The clock starts Sunday 15 Nov, 10:00 am Karachi time. A Sunday class 10:30-11:30 (made up, to fit the clock).
    world.student(SARA, {
      attendance: [{ courseCode: "GSC 121", courseTitle: "Linear Algebra", offeredCourseTitle: "Linear Algebra", creditHours: 3, classSection: "A", presentHours: 9, absentHours: 0, totalHours: 9, percentage: 100 }],
      timetable: [
        { offeredCourseId: "156720", courseTitle: "Linear Algebra", className: "A", weekDay: 7, startMinute: 630, minutes: 60, room: "E-307" },
        { offeredCourseId: "999", courseTitle: "Not on the attendance page", className: "A", weekDay: 2, startMinute: 600, minutes: 60, room: null },
      ],
    });
    await cycle();
    const saraId = (await handle.db.select().from(schema.portalAccounts).where(eq(schema.portalAccounts.enrollment, normaliseEnrollment(SARA))))[0]!.userId;
    const classes = await handle.db.select().from(schema.timetableClasses).where(eq(schema.timetableClasses.userId, saraId));
    expect(classes.map((c) => [c.courseCode, c.weekDay, c.startMinute, c.room]).sort()).toEqual([[null, 2, 600, null], ["GSC 121", 7, 630, "E-307"]]);
    const [acc] = await handle.db.select().from(schema.portalAccounts).where(eq(schema.portalAccounts.userId, saraId));
    expect(acc!.nextCheckAt.toISOString()).toBe(new Date("2026-11-15T11:45:00+05:00").toISOString()); // not the regular 12:00

    advance(105 * 60_000); // 11:45
    await cycle();
    expect(world.count("getAttendance", SARA)).toBe(2);
  });

  it("a timetable that can't be read never blocks attendance: credit hours stand in until it can", async () => {
    await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA, {
      attendance: [{ courseCode: "CSL 221", courseTitle: "DSA Lab", offeredCourseTitle: "DSA Lab", creditHours: 1, classSection: "A", presentHours: 6, absentHours: 0, totalHours: 6, percentage: 100 }],
      timetable: [{ offeredCourseId: "151746", courseTitle: "DSA Lab", className: "A", weekDay: 1, startMinute: 510, minutes: 180, room: null }],
    });
    world.failures[`${normaliseEnrollment(SARA)}|getTimetable`] = ["LAYOUT_CHANGED"];
    const r = await cycle();
    expect(r.status).toBe("ok");
    const rows = async () => handle.db.select().from(schema.attendanceSnapshots).where(eq(schema.attendanceSnapshots.courseCode, "CSL 221"));
    expect((await rows())[0]).toMatchObject({ weeklyHours: 3, sessionHours: 3, scheduleSource: "credits", scheduleCheckedAt: null });

    advance(2 * HOUR);
    await cycle(); // tried again, since it was never read
    expect((await rows())[0]).toMatchObject({ weeklyHours: 3, scheduleSource: "timetable" });
    expect(sara.timetable).toHaveLength(1);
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

describe("exam pages: GPA and the seating plan", () => {
  const HEADERS = ["Title", "Class", "Date", "Session", "Start Time", "Room", "Row", "Column"];
  const plan = (room: string, headers = HEADERS): CmsExamSeating => ({
    state: "published",
    tables: [{
      caption: "Final-Term, Fall-2026", headers,
      rows: [["DSA Lab", "BS-3 (A)", "", "", "", "N/A", "N/A", "N/A"], ["Linear Algebra", "BS-3 (A)", "12/01/2027", "Session - III", "02:30 PM", room, "3", "4"]],
    }],
    fingerprint: `fp-${room}`,
  });
  const seatingOf = async (userId: string) => (await handle.db.select().from(schema.examSeating).where(eq(schema.examSeating.userId, userId)))[0]!;

  it("a posted GPA is alerted to that student only, after a silent first read", async () => {
    const saraId = await addStudent(SARA, "sara@example.com");
    const sara = world.student(SARA, { gpa: [{ label: "Spring-2026", gpa: 2.79, cgpa: 3.01 }, { label: "Fall-2026", gpa: null, cgpa: null }] });
    await cycle();
    expect(mailer.take()).toEqual([]);

    advance(2 * HOUR);
    sara.gpa[1] = { label: "Fall-2026", gpa: 3.4, cgpa: 3.14 };
    await cycle();
    const mails = mailer.take();
    expect(recipients(mails)).toEqual(["sara@example.com"]);
    expect(mails[0]!.text).toContain("GPA posted");
    expect(mails[0]!.text).toContain("GPA 3.40");
    const rows = await handle.db.select().from(schema.resultSemesters).where(eq(schema.resultSemesters.userId, saraId)).orderBy(schema.resultSemesters.position);
    expect(rows.map((r) => [r.label, r.gpa, r.cgpa])).toEqual([["Spring-2026", 2.79, 3.01], ["Fall-2026", 3.4, 3.14]]);

    advance(2 * HOUR);
    await cycle();
    expect(mailer.take()).toEqual([]); // same GPA read back: nothing new
  });

  it("a seating plan is noticed at the next check, on the class-page visit, and everyone else is read in the same run", async () => {
    const [saraId, aliId] = [await addStudent(SARA, "sara@example.com"), await addStudent(ALI, "ali@example.com")];
    for (const who of [SARA, ALI]) world.student(who);
    await cycle();
    expect(mailer.take()).toEqual([]);

    // Half an hour later nobody's personal pages are due: only the owner signs in, for the class pages.
    advance(HOUR / 2);
    world.calls = [];
    await cycle();
    expect(world.count("signIn")).toBe(1);
    expect(world.count("getExamSeating", OWNER)).toBe(1);

    advance(HOUR / 2);
    world.calls = [];
    for (const who of [OWNER, SARA]) world.students[who]!.seating = plan("E-210"); // Ali's isn't out yet
    const r = await cycle();
    expect(r.status).toBe("ok");
    expect(world.count("getAttendance")).toBe(0);
    const mails = mailer.take();
    expect(recipients(mails)).toEqual(["owner@example.com", "sara@example.com"]);
    for (const m of mails) {
      expect(m.text).toContain("Exam seating plan is out");
      expect(m.text).toContain("Your rooms and seats for 1 paper"); // the lab has none
    }
    expect(await seatingOf(saraId)).toMatchObject({ state: "published", publishedAt: clock });
    expect(await seatingOf(aliId)).toMatchObject({ state: "none", checkedAt: clock });

    // The same news never signs Ali in twice.
    advance(HOUR / 2);
    world.calls = [];
    await cycle();
    expect(world.count("signIn", ALI)).toBe(0);
    expect(mailer.take()).toEqual([]);
  });

  it("a published plan is re-read hourly at most, alerts only for real changes, and says what moved", async () => {
    const owner = world.students[OWNER]!;
    await cycle();
    advance(HOUR / 2);
    owner.seating = plan("N/A");
    await cycle();
    expect(mailer.take()[0]!.text).toContain("1 paper, no rooms yet");

    advance(HOUR / 2);
    world.calls = [];
    owner.seating = plan("E-210");
    await cycle();
    expect(world.count("getExamSeating", OWNER)).toBe(0);
    advance(HOUR / 2);
    await cycle();
    const [mail] = mailer.take();
    expect(mail!.text).toContain("Exam seating plan changed");
    expect(mail!.text).toContain("room E-210, row 3, column 4");

    // Same papers under another fingerprint (how plans were stored before 24 Dec 2026): nothing to say.
    advance(HOUR);
    owner.seating = { ...plan("E-210"), fingerprint: "other" } as CmsExamSeating;
    await cycle();
    expect(mailer.take()).toEqual([]);
  });

  it("courses listed without any date or room are not a plan yet", async () => {
    await cycle();
    advance(HOUR / 2);
    const p = plan("E-210");
    world.students[OWNER]!.seating = { ...p, tables: [{ ...(p as any).tables[0], rows: [(p as any).tables[0].rows[0]] }] } as CmsExamSeating;
    await cycle();
    expect(mailer.take()).toEqual([]);
    expect(await seatingOf(deps.owner.id)).toMatchObject({ state: "none", tables: [], publishedAt: null });
  });

  it("a plan in an unknown layout still alerts the student, and tells the admin", async () => {
    await cycle();
    advance(HOUR / 2);
    world.students[OWNER]!.seating = plan("E-210", ["Paper", ...HEADERS.slice(1)]);
    await cycle();
    const mails = mailer.take();
    expect(mails.some((m) => m.text.includes("Exam seating plan is out"))).toBe(true);
    expect(mails.some((m) => m.subject.includes("a seating plan it can't read"))).toBe(true);
  });

  it("looking at the others: a paused account is left alone, and a wrong password stops nothing", async () => {
    await addStudent(SARA, "sara@example.com");
    await addStudent(ALI, "ali@example.com");
    for (const who of [SARA, ALI]) world.student(who);
    await cycle();
    await handle.db.update(schema.portalAccounts).set({ status: "needs_signin" }).where(eq(schema.portalAccounts.enrollment, normaliseEnrollment(ALI)));
    world.students[SARA]!.password = "changed";
    world.students[OWNER]!.seating = plan("E-210");
    advance(HOUR / 2);
    world.calls = [];
    const r = await cycle();
    expect(world.count("signIn", ALI)).toBe(0);
    expect(world.count("signIn", SARA)).toBe(1);
    expect(r.stats.problems.some((x) => x.startsWith("LOGIN_FAILED@"))).toBe(true);
    expect(recipients(mailer.take())).toEqual(["owner@example.com"]);
  });

  it("a broken seating plan page holds up nothing: attendance, results and the LMS still run, and the admin is told", async () => {
    world.failures.getExamSeating = ["LAYOUT_CHANGED"];
    const r = await cycle();
    expect(r.status).toBe("partial"); // a page it couldn't read, like any other layout change
    expect(world.count("getAttendance", OWNER)).toBe(1);
    expect(world.count("getResults", OWNER)).toBe(1);
    expect(world.count("getAssignments", OWNER)).toBeGreaterThan(0);
    expect(r.stats.problems).toContain("LAYOUT_CHANGED@seating:owner");
    expect(mailer.take().some((m) => m.subject.includes("a portal page changed"))).toBe(true);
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
    const sara = world.student(SARA, { attendance: [{ courseCode: "GSC 121", courseTitle: "LA", offeredCourseTitle: "LA", creditHours: 3, classSection: "A", presentHours: 1, absentHours: 0, totalHours: 1, percentage: 100 }] });
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T09:00:00+05:00")]; // due within a day: her submission is read
    await cycle(); // enrollments, attendance snapshot, results, seating plan and submission status exist now
    expect(await handle.db.select().from(schema.examSeating).where(eq(schema.examSeating.userId, saraId))).toHaveLength(1);
    sara.password = "changed";
    advance(2 * HOUR);
    await cycle();
    advance(HOUR / 2);
    await cycle(); // paused: a personal event and its delivery exist now
    expect((await handle.db.select().from(schema.itemStatus).where(eq(schema.itemStatus.userId, saraId))).length).toBe(1);
    await handle.db.insert(schema.pushSubscriptions).values({ userId: saraId, endpoint: "https://push.example/1", p256dh: "k", auth: "a" });

    await handle.db.delete(schema.users).where(eq(schema.users.id, saraId));
    for (const table of [schema.portalAccounts, schema.enrollments, schema.itemStatus, schema.events, schema.deliveries, schema.pushSubscriptions, schema.attendanceSnapshots, schema.resultSnapshots, schema.resultSemesters, schema.examSeating]) {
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

describe("push notifications", () => {
  let pusher: FakePusher;
  const device = (userId: string, endpoint: string) => handle.db.insert(schema.pushSubscriptions).values({ userId, endpoint, p256dh: "key", auth: "auth" });
  const devices = () => handle.db.select().from(schema.pushSubscriptions);
  const newLab = () => world.assignments[COAL]!.push(assignment("10", "Lab 10", "2026-11-22T23:55:00+05:00"));

  beforeEach(() => {
    pusher = new FakePusher();
    deps.pusher = pusher;
  });

  async function sara() {
    const id = await handle.db.insert(schema.users).values({}).returning().then(([u]) => u!.id); // no email: push only
    await handle.db.insert(schema.portalAccounts).values({ userId: id, enrollment: SARA, sealedPassword: seal(keys.publicKey, "pw", SARA), nextCheckAt: clock });
    world.student(SARA);
    return id;
  }

  it("a classmate without email gets one notification per check on every device", async () => {
    const id = await sara();
    await device(id, "https://push.example/phone");
    await device(id, "https://push.example/laptop");
    await cycle();
    advance(HOUR / 2);
    newLab();
    world.assignments[DSA]!.push(assignment("3", "Stacks", "2026-11-25T23:55:00+05:00"));
    const r = await cycle();

    const sent = pusher.take();
    expect(sent.map((p) => p.endpoint).sort()).toEqual(["https://push.example/laptop", "https://push.example/phone"]);
    const payload = JSON.parse(sent[0]!.message.payload);
    expect(payload).toEqual({ title: "📝 New assignment (+1 more)", body: expect.stringContaining("COAL Lab: Lab 10"), url: expect.stringMatching(/^\/alerts\?a=[0-9a-f-]{36}$/) });
    expect(sent[0]!.message.payload).not.toContain(SARA);
    expect(r.stats).toMatchObject({ pushSent: 2, emailsSent: 2 }); // the owner still gets email
    expect(recipients(mailer.take())).toEqual(["owner@example.com"]);

    advance(HOUR / 2);
    await cycle();
    expect(pusher.sent).toEqual([]);
  });

  it("a device that is gone is deleted; the other one still gets the alert", async () => {
    const id = await sara();
    await device(id, "https://push.example/old");
    await device(id, "https://push.example/new");
    await cycle();
    pusher.failures["https://push.example/old"] = ["gone"];
    advance(HOUR / 2);
    newLab();
    await cycle();
    expect(pusher.take().map((p) => p.endpoint)).toEqual(["https://push.example/new"]);
    expect((await devices()).map((d) => d.endpoint)).toEqual(["https://push.example/new"]);
  });

  it("a busy push service: the alert waits and arrives once, next check", async () => {
    const id = await sara();
    await device(id, "https://push.example/phone");
    await cycle();
    pusher.failures["https://push.example/phone"] = ["retry"];
    advance(HOUR / 2);
    newLab();
    expect((await cycle()).stats).toMatchObject({ pushSent: 0, pushFailed: 1 });
    advance(HOUR / 2);
    await cycle();
    expect(pusher.take()).toHaveLength(1);
    advance(HOUR / 2);
    await cycle();
    expect(pusher.sent).toEqual([]);
  });

  it("when someone's only device is gone, nothing is retried forever", async () => {
    const id = await sara();
    await device(id, "https://push.example/phone");
    await cycle();
    pusher.failures["https://push.example/phone"] = ["gone"];
    advance(HOUR / 2);
    newLab();
    await cycle();
    expect(await devices()).toEqual([]);
    advance(HOUR / 2);
    await cycle();
    const rows = await handle.db.select().from(schema.deliveries).where(eq(schema.deliveries.userId, id));
    expect(rows.map((d) => [d.channel, d.status, d.lastError])).toEqual([["push", "failed", "No device subscribed"]]);
  });

  it("an urgent reminder is sent as high priority and only lives until the deadline", async () => {
    const id = await sara();
    await device(id, "https://push.example/phone");
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(24 * HOUR); // 2 h left
    await cycle();
    const [p] = pusher.take().filter((x) => x.message.urgency === "high");
    const payload = JSON.parse(p!.message.payload);
    expect(payload.title).toBe("🚨 Due in 2 hours");
    expect(p!.message.ttlSeconds).toBe(3 * 3600);
  });

  it("without push keys the alerts wait, and go out once keys are set (unless a reminder went stale)", async () => {
    const id = await sara();
    await device(id, "https://push.example/phone");
    delete deps.pusher;
    world.assignments[COAL] = [assignment("9", "Lab 09", "2026-11-16T12:00:00+05:00")];
    await cycle();
    advance(7 * HOUR);
    newLab();
    await cycle(); // a new-assignment alert and a 24-hour reminder are now waiting
    advance(24 * HOUR); // the reminder's deadline has passed
    deps.pusher = pusher;
    await cycle();
    const [p] = pusher.take();
    expect(JSON.parse(p!.message.payload).title).toBe("📝 New assignment");
  });
});

describe("the mark watch", () => {
  // The clock starts Sunday 15 Nov, 10:00 am Karachi time. One made-up Sunday class, 10:30-11:30,
  // that Sara, Ali and Zain sit together.
  const LA_CLASS: CmsTimetableClass = { offeredCourseId: "156720", courseTitle: "Linear Algebra", className: "A", weekDay: 7, startMinute: 630, minutes: 60, room: "E-307" };
  const laRow = (present: number, absent = 0): CmsAttendanceRow => ({
    courseCode: "GSC 121", courseTitle: "Linear Algebra", offeredCourseTitle: "Linear Algebra", creditHours: 3, classSection: "A",
    presentHours: present, absentHours: absent, totalHours: present + absent, percentage: 100,
  });
  class FakeWaker {
    woken: string[][] = [];
    gone = new Set<string>();
    async wake(tokens: string[]) {
      this.woken.push([...tokens].sort());
      return { sent: tokens.filter((t) => !this.gone.has(t)).length, gone: tokens.filter((t) => this.gone.has(t)), failed: 0 };
    }
  }
  let waker: FakeWaker;
  const watch = () => runCycle(deps, "watch");
  const reads = () => ({ sara: world.count("getAttendance", SARA), ali: world.count("getAttendance", ALI), zain: world.count("getAttendance", ZAIN) });
  const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

  beforeEach(async () => {
    waker = new FakeWaker();
    deps.waker = waker;
    for (const [who, email] of [[SARA, "sara@example.com"], [ALI, "ali@example.com"], [ZAIN, "zain@example.com"]] as const) {
      const id = await addStudent(who, email);
      world.student(who, { attendance: [laRow(9)], timetable: [LA_CLASS] });
      await handle.db.insert(schema.widgetKeys).values({ keyHash: `hash-${who}`, userId: id, pushToken: `token-${who}` });
    }
    await cycle(); // 10:00: everyone's first check (silent baseline) and timetable
  });

  it("during and before class it does nothing; after it, one student is looked at for the whole class, and only their attendance page", async () => {
    const before = reads();
    const signIns = world.count("signIn");
    advance(5 * MIN); // 10:05, class not started
    expect((await watch()).stats.accounts).toBe(0);
    advance(10 * MIN); // 10:15
    expect((await watch()).stats.accounts).toBe(0);

    advance(30 * MIN); // 10:45, class on for 15 minutes: teachers often mark during class
    const r = await watch();
    expect(r.stats.accounts).toBe(1);
    expect(total(reads()) - total(before)).toBe(1);
    expect(world.count("signIn") - signIns).toBe(1);
    const lmsBefore = world.calls.filter((c) => c.includes("openLms")).length;
    advance(5 * MIN);
    await watch();
    expect(world.calls.filter((c) => c.includes("openLms")).length).toBe(lmsBefore); // never the LMS
    // A different student each time, so nobody's account is signed in to every 5 minutes.
    const after = reads();
    expect(Object.values(after).filter((n) => n > 1).length).toBe(2);
    expect(mailer.take()).toEqual([]);
  });

  it("once the teacher marks the class, everyone in it is read in the same run, alerted, and their widgets woken", async () => {
    advance(105 * MIN); // 11:45, class over 15 minutes ago, not marked yet
    await watch();
    for (const who of [SARA, ALI, ZAIN]) world.students[normaliseEnrollment(who)]!.attendance = [laRow(10)];

    advance(5 * MIN); // 11:50
    const before = reads();
    const r = await watch();
    const after = reads();
    expect([after.sara - before.sara, after.ali - before.ali, after.zain - before.zain]).toEqual([1, 1, 1]);
    expect(r.stats.events).toBe(3);
    expect(recipients(mailer.take())).toEqual(["ali@example.com", "sara@example.com", "zain@example.com"]);
    expect(waker.woken).toEqual([[`token-${normaliseEnrollment(ALI)}`, `token-${normaliseEnrollment(SARA)}`, `token-${normaliseEnrollment(ZAIN)}`].sort()]);
    expect(r.stats.widgetsWoken).toBe(3);

    // Marked: the class is no longer watched.
    advance(5 * MIN);
    expect((await watch()).stats.accounts).toBe(0);
  });

  it("a mark found by the regular check reads that student's classmates at once too", async () => {
    advance(105 * MIN); // 11:45: the regular check visits everyone 15 minutes after class anyway
    world.students[normaliseEnrollment(SARA)]!.attendance = [laRow(10)];
    world.students[normaliseEnrollment(ALI)]!.attendance = [laRow(9, 1)];
    const before = reads();
    await cycle();
    const after = reads();
    expect([after.sara - before.sara, after.ali - before.ali, after.zain - before.zain]).toEqual([1, 1, 1]); // each read once, no extra looks
    expect(mailer.take().map((m) => m.to).sort()).toEqual(["ali@example.com", "sara@example.com"]);
  });

  it("stops looking 4 hours after class, and forgets phones that are gone", async () => {
    advance(5 * HOUR + 31 * MIN); // 15:31
    expect((await watch()).stats.accounts).toBe(0);

    waker.gone.add(`token-${normaliseEnrollment(SARA)}`);
    world.students[normaliseEnrollment(SARA)]!.attendance = [laRow(10)];
    advance(2 * HOUR);
    await cycle(); // her regular check finds the late mark
    expect(waker.woken).toEqual([[`token-${normaliseEnrollment(SARA)}`]]);
    const tokens = (await handle.db.select().from(schema.widgetKeys)).map((k) => k.pushToken).filter(Boolean);
    expect(tokens).toHaveLength(2);
  });

  it("when the chosen student can't sign in, someone else in the class is looked at instead", async () => {
    world.students[normaliseEnrollment(SARA)]!.password = "changed";
    const saraId = (await account(SARA)).userId;
    // Sara was looked at longest ago, so she is picked first.
    await updateAccount(handle.db, saraId, { attendanceCheckedAt: new Date(clock.getTime() - HOUR) }, clock);
    for (const who of [SARA, ALI, ZAIN]) world.students[normaliseEnrollment(who)]!.attendance = [laRow(10)];
    advance(105 * MIN); // 11:45
    const r = await watch();
    expect(r.stats.problems.filter((p) => p.startsWith("LOGIN_FAILED"))).toHaveLength(1);
    expect(recipients(mailer.take())).toEqual(["ali@example.com", "zain@example.com"]);
    expect((await account(SARA)).loginFailures).toBe(1); // tried once, not again in the same run
  });
});

describe("the LMS's opaque ids (17 Nov 2026)", () => {
  const lesson = (offeredCourseId: string, courseTitle: string): CmsTimetableClass => ({ offeredCourseId, courseTitle, className: "A", weekDay: 2, startMinute: 600, minutes: 60, room: "E-1" });
  const someAttendance: CmsAttendanceRow = {
    courseCode: "CSC 221", courseTitle: "Data Structures & Algorithm", offeredCourseTitle: "Data Structures & Algorithm", creditHours: 3, classSection: "A",
    presentHours: 9, absentHours: 0, totalHours: 9, percentage: 100,
  };

  it("courses are matched to their class sections by the timetable: nothing is duplicated or re-announced", async () => {
    world.student(OWNER, { attendance: [someAttendance], timetable: [lesson("151745", "Data Structures & Algorithm"), lesson("151748", "COAL Lab")] });
    await cycle();
    mailer.take();
    const coursesBefore = (await handle.db.select().from(schema.courses)).length;
    const itemsBefore = (await itemRows()).length;

    world.opaque = true;
    advance(30 * MIN);
    const r = await cycle();
    expect(r.status).toBe("ok");
    expect(mailer.take()).toEqual([]);
    expect((await handle.db.select().from(schema.courses)).length).toBe(coursesBefore);
    expect((await itemRows()).length).toBe(itemsBefore);

    // And a new assignment is still announced, in the right course.
    world.assignments[DSA]!.push(assignment("3", "Graphs", "2026-12-05T23:55:00+05:00"));
    advance(30 * MIN);
    await cycle();
    const [mail] = mailer.take();
    expect(mail!.text).toContain("Graphs");
    expect(mail!.text).toContain("Data Structures & Algorithm");
  });

  it("without a timetable match, the course the student was already in stands in; an unknown one is skipped, and they keep their courses", async () => {
    world.student(OWNER, { attendance: [someAttendance], timetable: [lesson("151745", "Data Structures & Algorithm")] });
    await cycle(); // COAL is known from this (old-format) visit
    world.opaque = true;
    advance(30 * MIN);
    expect((await cycle()).status).toBe("ok"); // COAL found through the existing enrollment

    world.students[normaliseEnrollment(OWNER)]!.courses = [DSA, COAL, PHY]; // a course nobody can place
    world.assignments[PHY] = [assignment("1", "Vectors", "2026-12-01T23:55:00+05:00")];
    advance(30 * MIN);
    const r = await cycle();
    expect(r.stats.problems).toContain("COURSE_UNMATCHED@owner");
    const enrolled = await handle.db.select().from(schema.enrollments);
    expect(enrolled).toHaveLength(2);
    expect((await handle.db.select().from(schema.courses)).map((c) => c.title).sort()).toEqual(["COAL Lab", "Data Structures & Algorithm"]);
    expect(mailer.take().filter((m) => m.text.includes("Vectors"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Teacher surveys and community service
// ---------------------------------------------------------------------------------------------

/** The real survey forms (scrubbed live captures, 23 Dec 2026), parsed by the real parser. */
const surveyFixture = (name: string) =>
  parseSurveyForm({
    url: "https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v=x",
    body: readFileSync(fileURLToPath(new URL(`../../../packages/portal-client/test/fixtures/cms/${name}`, import.meta.url)), "utf8"),
  });
const FORM1 = surveyFixture("survey-form-1.html");
const FORM10 = surveyFixture("survey-form-10.html");

/** One pending survey of the given form for a course, as the QA Surveys list and the form show it. */
const pendingSurvey = (form: CmsSurveyForm, course: string) => ({
  item: {
    semester: "Fall-2026", formName: form.formName, formNumber: form.formNumber, courseLabel: `On-Campus ${course} BS (XX)-1 (A) Morning`, status: "",
    evaluateUrl: `https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v=${encodeURIComponent(course)}${form.formNumber}`,
  },
  form: { ...form, courseTitle: course },
});

const ABOUT = { study: "Full Time", disabled: "No", gender: "Female", ageGroup: "Less than 22", campus: "Collaborative" } as const;

/** Turns on "Fill them for me" for a student, as the web app saves it. */
async function fillForMe(userId: string, over: { about?: typeof ABOUT | null; preset?: "agree" | "mixed_positive" | "neutral"; at?: Date } = {}) {
  const prefs = { base: { preset: over.preset ?? "agree" }, courses: {}, about: over.about === undefined ? ABOUT : over.about, attendance: "auto" as const };
  const at = over.at ?? clock;
  await handle.db.insert(schema.surveyPrefs).values({ userId, mode: "auto", prefs, confirmedAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: schema.surveyPrefs.userId, set: { mode: "auto", prefs, confirmedAt: at, updatedAt: at, stoppedReason: null } });
}

/** The option label the form got for question `number`. */
const sent = (form: CmsSurveyForm, fields: Record<string, string>, number: number) => {
  const q = form.questions.find((x) => x.number === number)!;
  return q.options.find((o) => o.value === fields[q.name])?.label;
};

describe("teacher surveys", () => {
  const ownerId = async () => (await account(OWNER)).userId;
  const subjects = () => mailer.take().map((m) => m.subject);

  it("while surveys are pending the CMS pages are still read, the LMS is left alone, and the student is told once", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.surveys = [pendingSurvey(FORM10, "Data Structures & Algorithm"), pendingSurvey(FORM1, "Data Structures & Algorithm")];
    const r = await cycle();

    expect(world.count("getAttendance", OWNER)).toBe(1); // used to stop at sign-in
    expect(world.count("getResults", OWNER)).toBe(1);
    expect(world.count("openLms", OWNER)).toBe(0); // no point: the list said the LMS is locked
    expect(world.posted).toEqual([]); // nobody chose "Fill them for me"
    expect(r.stats.problems).toContain("SURVEY_LOCK@owner");
    expect((await account(OWNER)).surveyLockedAt).not.toBeNull();

    // The app can show the pending surveys, and the questions of both forms, before anything is filled.
    expect((await handle.db.select().from(schema.surveyPending)).map((p) => p.formName).sort()).toEqual([FORM1.formName, FORM10.formName].sort());
    expect((await handle.db.select().from(schema.surveyForms)).map((f) => f.formNumber).sort()).toEqual([1, 10]);
    const [mail] = mailer.take();
    expect(mail!.subject).toContain("Teacher surveys are open");
    expect(mail!.text).toContain("fill them for you");

    advance(HOUR / 2);
    await cycle();
    expect(mailer.sent).toEqual([]); // told once
    expect(world.count("openSurvey")).toBe(2); // each form is learned once
  });

  it("'Fill them for me' fills every pending survey with the student's answers, then the LMS opens in the same visit", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.attendance = [{ courseCode: "CSC 221", courseTitle: "Data Structures & Algorithm", offeredCourseTitle: "Data Structures & Algorithm", creditHours: 3, classSection: "A", presentHours: 20, absentHours: 7, totalHours: 27, percentage: 74 }];
    me.surveys = [pendingSurvey(FORM10, "Data Structures & Algorithm"), pendingSurvey(FORM1, "Data Structures & Algorithm")];
    await fillForMe(await ownerId());

    const r = await cycle();
    expect(world.posted).toHaveLength(2);
    const teacher = world.posted.find((p) => p.key.includes("Form-10"))!.fields;
    const course = world.posted.find((p) => p.key.includes("Form-1)"))!.fields;
    expect(sent(FORM10, teacher, 1)).toBe("Agree");
    expect(sent(FORM1, course, 5)).toBe("61-80%"); // from their own attendance in that course (74%), read in the same visit
    expect(sent(FORM1, course, 42)).toBe("Female"); // the "about you" block, from their answers

    expect(world.count("openLms", OWNER)).toBe(1);
    expect(world.count("getAssignments", OWNER)).toBeGreaterThan(0); // carried its classes as usual
    expect(r.stats.problems).not.toContain("SURVEY_LOCK@owner");
    expect((await account(OWNER)).surveyLockedAt).toBeNull();
    expect(await handle.db.select().from(schema.surveyPending)).toEqual([]);
    expect((await handle.db.select().from(schema.surveySubmissions)).map((s) => [s.outcome, s.preset])).toEqual([["accepted", "agree"], ["accepted", "agree"]]);
    // One alert: done. No "surveys are open" first.
    expect(subjects()).toEqual(["✅ Teacher surveys done: 2 surveys filled with your answers"]);
  });

  it("never guesses: a survey it can't answer is left for the student, who is told once; it's tried again after they change their answers", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.surveys = [pendingSurvey(FORM10, "Linear Algebra"), pendingSurvey(FORM1, "Linear Algebra")];
    await fillForMe(await ownerId(), { about: null });

    await cycle();
    expect(world.posted.map((p) => p.key)).toEqual([surveyKey(pendingSurvey(FORM10, "Linear Algebra").item)]); // the teacher form needs no "about you"
    const mails = subjects();
    expect(mails).toHaveLength(1); // one digest: "needs you" + "1 filled, 1 to go", no "surveys are open"
    expect(mails[0]).toContain("(+1 more)");
    expect((await account(OWNER)).surveyLockedAt).not.toBeNull();
    expect((await account(OWNER)).nextCheckAt.getTime()).toBe(clock.getTime()); // still filling: back at the next check

    advance(HOUR / 2);
    await cycle();
    expect(world.posted).toHaveLength(1); // not tried again with the same answers
    expect(mailer.sent).toEqual([]);

    advance(HOUR / 2);
    await fillForMe(await ownerId(), { about: ABOUT }); // they answered "about you" in the app
    await cycle();
    expect(world.posted).toHaveLength(2);
    expect((await account(OWNER)).surveyLockedAt).toBeNull();
  });

  it("a survey the CMS doesn't take stops filling for that student, tells them and the admin, and is never resent", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.surveys = [pendingSurvey(FORM10, "Linear Algebra"), pendingSurvey(FORM10, "Data Structures & Algorithm")];
    await fillForMe(await ownerId());
    world.refuseSurveys = true;

    await cycle();
    expect(world.posted).toHaveLength(1); // stopped at the first
    const [prefs] = await handle.db.select().from(schema.surveyPrefs);
    expect(prefs!.stoppedReason).toBe("not_accepted");
    const mails = subjects();
    expect(mails.some((s) => s.includes("a survey wasn't accepted"))).toBe(true); // the admin
    expect(mails.some((s) => s.includes("A teacher survey needs you"))).toBe(true); // the student

    advance(HOUR / 2);
    await cycle();
    expect(world.posted).toHaveLength(1);
  });

  it("SURVEY_AUTOFILL=off: nothing is sent for anyone, whatever they chose", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.surveys = [pendingSurvey(FORM10, "Linear Algebra")];
    await fillForMe(await ownerId());
    deps.surveyAutofill = false;
    await cycle();
    expect(world.posted).toEqual([]);
    expect(world.count("submitSurvey")).toBe(0);
    expect(subjects()[0]).toContain("Teacher surveys are open");
  });

  it("fills at most 10 surveys per visit and carries on at the next check", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.surveys = Array.from({ length: 12 }, (_, i) => pendingSurvey(FORM10, `Course ${i + 1}`));
    await fillForMe(await ownerId());
    await cycle();
    expect(world.posted).toHaveLength(10);
    expect(subjects()[0]).toContain("10 surveys filled, 2 to go");
    advance(HOUR / 2);
    await cycle();
    expect(world.posted).toHaveLength(12);
    expect((await account(OWNER)).surveyLockedAt).toBeNull();
  });

  it("a classmate's pending surveys are read on their own visits; the mark watch still signs them in", async () => {
    const saraId = await addStudent(SARA, "sara@example.com");
    world.student(SARA, { surveys: [pendingSurvey(FORM10, "Linear Algebra")] });
    await cycle();
    expect(world.count("getSurveys", SARA)).toBe(1);
    expect((await handle.db.select().from(schema.surveyPending).where(eq(schema.surveyPending.userId, saraId)))).toHaveLength(1);
    expect(world.count("getAttendance", SARA)).toBe(1);
  });
});

describe("community service", () => {
  const act = (organization: string, hours: number, completedOn: string) => ({ semester: "Fall-2026", organization, jobTitle: null, completedOn, hours });

  it("the first read is silent; newly credited hours are alerted with the total; read at most every 3 hours", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.community = { activities: [act("Tree plantation drive", 3, "2026-10-14")], totalHours: 3 };
    await cycle();
    expect(mailer.sent).toEqual([]);
    expect(await handle.db.select().from(schema.communityServices)).toHaveLength(1);

    me.community = { activities: [...me.community.activities, act("Food packing drive", 4, "2026-12-03")], totalHours: 7 };
    advance(2 * HOUR);
    await cycle();
    expect(world.count("getCommunityServices")).toBe(1); // a personal visit, but only 2 h since the last read
    advance(2 * HOUR);
    await cycle();
    expect(world.count("getCommunityServices")).toBe(2);
    const [mail] = mailer.take();
    expect(mail!.subject).toBe("🤝 Community service credited: 4 h for Food packing drive");
    expect(mail!.text).toContain("Total: 7 h.");
  });

  it("a page that suddenly shows nothing doesn't wipe what's stored, so nothing is announced twice", async () => {
    const me = world.students[normaliseEnrollment(OWNER)]!;
    me.community = { activities: [act("Tree plantation drive", 3, "2026-10-14")], totalHours: 3 };
    await cycle();
    me.community = { activities: [], totalHours: 0 };
    advance(3 * HOUR);
    await cycle();
    expect(await handle.db.select().from(schema.communityServices)).toHaveLength(1);
    me.community = { activities: [act("Tree plantation drive", 3, "2026-10-14")], totalHours: 3 };
    advance(3 * HOUR);
    await cycle();
    expect(mailer.sent).toEqual([]);
  });

  it("a changed page emails the admin and never fails the visit", async () => {
    world.failures.getCommunityServices = ["LAYOUT_CHANGED"];
    const r = await cycle();
    expect(r.stats.problems).toContain("LAYOUT_CHANGED@community:owner");
    expect(world.count("getAssignments")).toBeGreaterThan(0);
    expect(mailer.take().map((m) => m.subject)).toEqual(["⚠️ Bahria Alerts: a portal page changed"]);
  });
});
