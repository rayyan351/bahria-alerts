/*
 * Fills a DEVELOPMENT database with a demo student, courses and a few days of alerts, and prints a
 * session token to sign the browser in (set it as the __Host-ba_session cookie on localhost).
 *
 *   pnpm --filter @bahria-alerts/web seed:demo
 *
 * Safety: refuses to run on any database that has an owner account. Production always has one.
 * Uses apps/web/.env.local (point it at the schema-only "dev" Neon branch).
 */
import { connect, schema } from "@bahria-alerts/db";
import { eq } from "drizzle-orm";
import { parseSurveyForm } from "@bahria-alerts/portal-client";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

process.loadEnvFile(new URL("../.env.local", import.meta.url));
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set in apps/web/.env.local");

const { db, close } = connect(url);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = new Date();
const ago = (ms: number) => new Date(now.getTime() - ms);
const ahead = (ms: number) => new Date(now.getTime() + ms).toISOString();

try {
  const owners = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isOwner, true));
  if (owners.length > 0) throw new Error("This database has an owner account: it looks like production. Refusing to seed.");

  // Start clean: the demo student and everything about them goes (cascade), plus demo courses.
  const ENROLLMENT = "02-134241-099";
  const [old] = await db.select().from(schema.portalAccounts).where(eq(schema.portalAccounts.enrollment, ENROLLMENT));
  if (old) await db.delete(schema.users).where(eq(schema.users.id, old.userId));
  await db.delete(schema.courses).where(eq(schema.courses.semesterCode, "demo"));

  const [user] = await db.insert(schema.users).values({ name: "Demo Student" }).returning();
  const userId = user!.id;
  await db.insert(schema.portalAccounts).values({
    userId, enrollment: ENROLLMENT, status: "active", lastCheckedAt: ago(12 * MIN), lastSignInAt: ago(12 * MIN), nextCheckAt: new Date(now.getTime() + 108 * MIN),
  });

  const titles = ["COAL Lab", "Data Structures & Algorithms", "Linear Algebra", "Probability & Statistics", "Discrete Structures", "Islamic Studies"];
  const courses = await db
    .insert(schema.courses)
    .values(titles.map((title, i) => ({ semesterCode: "demo", semesterEncodedId: "ZGVtbw==", offeredCourseId: `demo-${i}`, encodedId: `ZGVtbw${i}`, title })))
    .returning();
  const id = (t: string) => courses.find((c) => c.title === t)!.id;
  await db.insert(schema.enrollments).values(courses.map((c) => ({ userId, courseId: c.id, muted: c.title === "Islamic Studies" })));

  // Items the class alerts point at, so the alerts get their LMS buttons; Lab 9 is already submitted.
  const item = async (course: string, type: string, title: string, deadline: string | null, data: Record<string, unknown> = {}, firstSeen: Date = ago(10 * DAY)) =>
    (await db.insert(schema.items).values({ courseId: id(course), type, key: title, title, data, deadlineAt: deadline ? new Date(deadline) : null, firstSeenAt: firstSeen }).returning())[0]!.id;
  const items: Record<string, string> = {
    "Assignment 3: Linked Lists": await item("Data Structures & Algorithms", "assignment", "Assignment 3: Linked Lists", ahead(2 * HOUR + 35 * MIN), { number: "3", hasFile: true, hasSolution: false, extension: null }, ago(2 * DAY)),
    "Lab 10: Pipelining": await item("COAL Lab", "assignment", "Lab 10: Pipelining", ahead(74 * HOUR), { number: "10", hasFile: true, hasSolution: false, extension: null }, ago(5 * HOUR)),
    "Assignment 2": await item("Probability & Statistics", "assignment", "Assignment 2", ahead(46 * HOUR), { number: "2", extension: { label: "Extended only for missing", missingOnly: true } }),
    "Graphs and trees": await item("Discrete Structures", "lecture", "Graphs and trees", null, { week: "9", fileNames: [], fileCount: 2, videoLinks: [] }, ago(DAY)),
    "Quiz 2": await item("Discrete Structures", "quiz", "Quiz 2", null, { number: "2", hasQuizFile: true, hasSolution: true }),
    "Lab 9: Hazards": await item("COAL Lab", "assignment", "Lab 9: Hazards", ahead(20 * HOUR), { number: "9", hasFile: true, hasSolution: false, extension: null }),
    "Quiz 3": await item("Linear Algebra", "quiz", "Quiz 3", null, { number: "3", hasQuizFile: false, hasSolution: false }, ago(3 * HOUR)),
  };
  // More of COAL Lab, so a course page has something in every tab.
  await item("COAL Lab", "assignment", "Lab 8: Interrupts", ago(6 * DAY).toISOString(), { number: "8", hasFile: true, hasSolution: true, extension: null });
  for (const [week, title, files] of [["8", "Interrupts and the stack", 2], ["9", "Pipelining", 3], ["10", "Hazards and forwarding", 1]] as const) {
    await item("COAL Lab", "lecture", title, null, { week, fileNames: [], fileCount: files, videoLinks: week === "9" ? ["https://example.test/v"] : [] }, week === "10" ? ago(20 * HOUR) : ago(9 * DAY));
  }
  await item("COAL Lab", "quiz", "Quiz 1: Registers", null, { number: "1", hasQuizFile: true, hasSolution: true });
  await db.insert(schema.itemStatus).values({ userId, itemId: items["Lab 9: Hazards"]!, submitted: true, checkedAt: ago(12 * MIN) });

  const ev = (kind: string, createdAt: Date, payload: Record<string, unknown>, course?: string, personal = false) => ({
    kind, createdAt, payload: { ...payload, ...(course ? { courseTitle: course } : {}) },
    audience: personal ? "personal" : "class", userId: personal ? userId : null, courseId: course && !personal ? id(course) : null,
    itemId: !personal && typeof payload.title === "string" ? (items[payload.title] ?? null) : null,
  });

  await db.insert(schema.events).values([
    ev("reminder_3h", ago(25 * MIN), { title: "Assignment 3: Linked Lists", deadline: ahead(2 * HOUR + 35 * MIN) }, "Data Structures & Algorithms"),
    ev("item_created", ago(2 * HOUR), { itemType: "assignment", title: "Lab 10: Pipelining", deadline: ahead(74 * HOUR) }, "COAL Lab"),
    ev("attendance_marked", ago(3 * HOUR), { presentDelta: 1.5, absentDelta: 0, presentHours: 27, totalHours: 30, percentage: 90 }, "Linear Algebra", true),
    ev("deadline_changed", ago(5 * HOUR), { title: "Assignment 2", from: ago(6 * HOUR).toISOString(), to: ahead(46 * HOUR), extension: { missingOnly: true } }, "Probability & Statistics"),
    ev("files_added", ago(26 * HOUR), { title: "Graphs and trees", week: "9", fileNames: ["Week9-Graphs.pdf", "Week9-Trees.pptx"] }, "Discrete Structures"),
    ev("attendance_marked", ago(28 * HOUR), { presentDelta: 0, absentDelta: 1.5, presentHours: 19.5, totalHours: 27, percentage: 72.22 }, "Probability & Statistics", true),
    ev("solution_released", ago(30 * HOUR), { itemType: "quiz", title: "Quiz 2", fileName: "Quiz2-Solution.pdf" }, "Discrete Structures"),
    ev("result_posted", ago(52 * HOUR), { grade: "A-", previousGrade: null }, "Programming Fundamentals", true),
    ev("file_changed", ago(55 * HOUR), { itemType: "assignment", title: "Lab 9: Hazards", fileName: "Lab9-v2.docx", deadline: ahead(20 * HOUR) }, "COAL Lab"),
    ev("item_created", ago(76 * HOUR), { itemType: "quiz", title: "Quiz 3" }, "Linear Algebra"),
    ev("item_created", ago(80 * HOUR), { itemType: "assignment", title: "Muted course assignment", deadline: ahead(90 * HOUR) }, "Islamic Studies"),
  ]);

  // Attendance in every state. Weekly hours as the CMS timetable gives them; 25% of 16 weeks may be missed.
  const att = (courseCode: string, courseTitle: string, presentHours: number, absentHours: number, creditHours: number, weeklyHours: number | null, sessionHours: number | null) => ({
    userId, courseCode, courseTitle, presentHours, absentHours, totalHours: presentHours + absentHours,
    percentage: presentHours + absentHours ? Math.round((presentHours / (presentHours + absentHours)) * 100) : null,
    creditHours, weeklyHours, sessionHours, scheduleSource: weeklyHours ? "timetable" : null, scheduleCheckedAt: weeklyHours ? ago(3 * HOUR) : null, updatedAt: ago(12 * MIN),
  });
  await db.insert(schema.attendanceSnapshots).values([
    att("GSC 121", "Linear Algebra", 27, 3, 3, 3, null), // 12 allowed, 9 left
    att("CSC 221", "Data Structures & Algorithm", 22.5, 10.5, 3, 3, 1.5), // 1.5 left: one class
    att("CEN 323", "Computer Organization & Assembly Language", 17, 9, 2, 2, 2), // 8 allowed: 1 over
    att("CSL 221", "Data Structures & Algorithm Lab", 24, 3, 1, 3, 3), // 12 allowed, 9 left: 3 labs
    att("ENG 134", "Communication Skills", 20, 2, 2, 2, 2), // 8 allowed, 6 left
    att("HSS 219", "Civic & Community Engagement", 0, 0, 2, null, null), // nothing yet; credits stand in
  ]);

  // A timetable around the current time, so Today shows every state: a class marked present, one finished
  // but not marked yet, one on now, one later; and tomorrow's classes.
  const local = new Date(now.getTime() + 5 * HOUR);
  const weekDay = local.getUTCDay() === 0 ? 7 : local.getUTCDay();
  const minute = Math.floor((local.getUTCHours() * 60 + local.getUTCMinutes()) / 15) * 15;
  const midnight = new Date(now.getTime() - (local.getUTCHours() * 60 + local.getUTCMinutes()) * MIN - local.getUTCSeconds() * 1000 - local.getUTCMilliseconds());
  const slot = (day: number, start: number, minutes: number, courseCode: string, courseTitle: string, room: string) =>
    ({ userId, weekDay: day, startMinute: start, minutes, offeredCourseId: courseCode, courseTitle, courseCode, room });
  const today = [
    slot(weekDay, minute - 270, 180, "CSL 221", "Data Structures & Algorithm Lab", "Lab-3"),
    slot(weekDay, minute - 75, 60, "ENG 134", "Communication Skills", "E-204"),
    slot(weekDay, minute - 15, 60, "GSC 121", "Linear Algebra", "E-307"),
    slot(weekDay, minute + 60, 60, "CEN 323", "Computer Organization & Assembly Language", "E-106"),
  ].filter((c) => c.startMinute >= 0 && c.startMinute + c.minutes <= 24 * 60);
  const tomorrow = (weekDay % 7) + 1;
  await db.insert(schema.timetableClasses).values([
    ...today,
    slot(tomorrow, 8 * 60 + 30, 120, "CSC 221", "Data Structures & Algorithm", "E-106"),
    slot(tomorrow, 10 * 60 + 30, 60, "GSC 121", "Linear Algebra", "E-307"),
    slot(tomorrow, 11 * 60 + 30, 60, "GSC 121", "Linear Algebra", "E-307"),
  ]);
  const lab = today.find((c) => c.courseCode === "CSL 221");
  if (lab) {
    await db.insert(schema.events).values({
      kind: "attendance_marked", audience: "personal", userId, createdAt: new Date(midnight.getTime() + (lab.startMinute + lab.minutes + 10) * MIN),
      payload: { courseCode: "CSL 221", courseTitle: "Data Structures & Algorithm Lab", presentDelta: 3, absentDelta: 0, presentHours: 27, absentHours: 3, totalHours: 30 },
    });
  }

  // Teacher surveys blocking the LMS (both real forms, from the scrubbed fixtures), and credited community service.
  for (const n of [1, 10]) {
    const form = parseSurveyForm({
      url: "https://cms.bahria.edu.pk/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx",
      body: readFileSync(new URL(`../../../packages/portal-client/test/fixtures/cms/survey-form-${n}.html`, import.meta.url), "utf8"),
    });
    await db.insert(schema.surveyForms).values({ formName: form.formName, formNumber: n, questions: form.questions, seenAt: now })
      .onConflictDoUpdate({ target: schema.surveyForms.formName, set: { questions: form.questions, seenAt: now } });
    for (const title of ["Linear Algebra", "Data Structures & Algorithm", "Communication Skills"]) {
      const label = `On-Campus ${title} BS (XX)-3 (A) Morning`;
      await db.insert(schema.surveyPending).values({ userId, surveyKey: `Fall-2026|${form.formName}|${label}`, semester: "Fall-2026", formName: form.formName, courseLabel: label, seenAt: now });
    }
  }
  await db.update(schema.portalAccounts).set({ surveyLockedAt: ago(3 * HOUR), communityCheckedAt: ago(40 * MIN) }).where(eq(schema.portalAccounts.userId, userId));
  await db.insert(schema.communityServices).values([
    { userId, activityKey: "demo-1", semester: "Fall-2026", organization: "Food packing drive", jobTitle: "Volunteer", completedOn: "2026-12-03", hours: 4 },
    { userId, activityKey: "demo-2", semester: "Spring-2026", organization: "Tree plantation drive", jobTitle: null, completedOn: "2026-04-14", hours: 3 },
  ]);

  // Finals under way: one paper done, the next in two days, one still without a room, and a lab with no paper.
  const examDay = (days: number) => new Date(now.getTime() + 5 * HOUR + days * DAY).toISOString().slice(0, 10).split("-").reverse().join("/");
  const paper = (title: string, date: string, room: string, row: string, column: string) => [title, "BS (XX)-3 (A) Morning", date, date ? "Session - III" : "", date ? "02:30 PM" : "", room, row, column];
  await db.insert(schema.examSeating).values({
    userId, state: "published", fingerprint: "demo", publishedAt: ago(3 * HOUR), checkedAt: ago(12 * MIN),
    tables: [{
      caption: "Final-Term, Fall-2026", headers: ["Title", "Class", "Date", "Session", "Start Time", "Room", "Row", "Column"],
      rows: [
        paper("Data Structures & Algorithm Lab", "", "N/A", "N/A", "N/A"),
        paper("Communication Skills", examDay(-1), "E-205", "4", "3"),
        paper("Computer Organization & Assembly Language", examDay(2), "Q - 317", "6", "1"),
        paper("Linear Algebra", examDay(4), "E-210", "3", "4"),
        paper("Data Structures & Algorithm", examDay(7), "N/A", "N/A", "N/A"),
      ],
    }],
  });

  const token = randomBytes(32).toString("base64url");
  await db.insert(schema.sessions).values({ tokenHash: createHash("sha256").update(token).digest("hex"), userId, expiresAt: new Date(now.getTime() + 7 * 24 * HOUR), userAgent: "seed-demo" });

  console.log(`Seeded the demo student (${ENROLLMENT}) with ${titles.length} courses and 11 alerts.`);
  console.log(`Session token (localhost only): ${token}`);
} finally {
  await close();
}
