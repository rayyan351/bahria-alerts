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
import { createHash, randomBytes } from "node:crypto";

process.loadEnvFile(new URL("../.env.local", import.meta.url));
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set in apps/web/.env.local");

const { db, close } = connect(url);
const MIN = 60_000;
const HOUR = 60 * MIN;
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

  const ev = (kind: string, createdAt: Date, payload: Record<string, unknown>, course?: string, personal = false) => ({
    kind, createdAt, payload: { ...payload, ...(course ? { courseTitle: course } : {}) },
    audience: personal ? "personal" : "class", userId: personal ? userId : null, courseId: course && !personal ? id(course) : null,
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

  const token = randomBytes(32).toString("base64url");
  await db.insert(schema.sessions).values({ tokenHash: createHash("sha256").update(token).digest("hex"), userId, expiresAt: new Date(now.getTime() + 7 * 24 * HOUR), userAgent: "seed-demo" });

  console.log(`Seeded the demo student (${ENROLLMENT}) with ${titles.length} courses and 11 alerts.`);
  console.log(`Session token (localhost only): ${token}`);
} finally {
  await close();
}
