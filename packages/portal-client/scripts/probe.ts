/**
 * Live smoke test against the real portals, using YOUR account. Read-only.
 *
 *   cp .env.example .env    # fill in your enrollment and password
 *   pnpm probe              # or: pnpm probe --course "Data Structures"
 *
 * Prints what the checker would see: courses, assignments, lecture notes, attendance and results.
 */
import "dotenv/config";
import { BahriaPortalClient, CAMPUS, isPortalError, type LmsAssignment } from "../src/index.js";

const args = process.argv.slice(2);
const courseFilter = args.includes("--course") ? args[args.indexOf("--course") + 1]?.toLowerCase() : undefined;
const skipCms = args.includes("--lms-only");

const enrollment = process.env.BAHRIA_ENROLLMENT;
const password = process.env.BAHRIA_PASSWORD;
if (!enrollment || !password) {
  console.error("Set BAHRIA_ENROLLMENT and BAHRIA_PASSWORD in packages/portal-client/.env (see .env.example).");
  process.exit(1);
}

const fmtDeadline = (a: LmsAssignment) => {
  if (!a.deadline) return "no deadline";
  const ext = a.extension ? `  (extended${a.extension.missingOnly ? " for missing only" : ""}; was ${a.originalDeadline?.raw})` : "";
  return `${a.deadline.raw}${ext}`;
};

async function main() {
  const client = new BahriaPortalClient();
  const t0 = Date.now();

  console.log("Signing in to the CMS…");
  await client.signIn({ enrollment: enrollment!, password: password!, campusId: process.env.BAHRIA_CAMPUS_ID ?? CAMPUS.KARACHI });
  console.log("✓ Signed in");

  if (!skipCms) {
    const attendance = await client.getAttendance();
    console.log(`\nATTENDANCE (${attendance.length} courses)`);
    for (const a of attendance) {
      console.log(`  ${a.courseCode.padEnd(9)} ${a.courseTitle.slice(0, 45).padEnd(45)} ${a.presentHours}/${a.totalHours} h  ${a.percentage ?? "-"}%`);
    }
    const semesters = await client.getResultSemesters();
    const results = semesters.flatMap((s) => s.courses);
    const pending = results.filter((r) => r.grade === null).length;
    for (const s of semesters) {
      console.log(`  ${s.label.padEnd(12)} GPA ${s.gpa?.toFixed(2) ?? "N/A"}  CGPA ${s.cgpa?.toFixed(2) ?? "N/A"}${s.summaryFound ? "" : "  (no GPA row!)"}`);
    }
    const seating = await client.getExamSeating();
    console.log(
      seating.state === "none"
        ? "SEATING PLAN: none published"
        : `SEATING PLAN: published, ${seating.tables.length} table(s), ${seating.tables.reduce((n, t) => n + t.rows.length, 0)} row(s)`,
    );
    console.log(`\nRESULTS: ${results.length} course results across ${new Set(results.map((r) => r.tableIndex)).size} semesters, ${pending} not posted yet`);
  }

  console.log("\nOpening the LMS…");
  await client.openLms();
  console.log("✓ LMS open");

  const ctx = await client.getLmsContext();
  const semester = ctx.semesters.find((s) => s.selected) ?? ctx.semesters[0]!;
  const courses = ctx.courses.filter((c) => !courseFilter || c.title.toLowerCase().includes(courseFilter));
  console.log(`\nSemester: ${semester.label} (code ${semester.code}), ${courses.length} course(s)`);

  let totalAssignments = 0;
  for (const course of courses) {
    const [assignments, notes, quizzes, announcements] = [
      await client.getAssignments(semester.encodedId, course.encodedId),
      await client.getLectureNotes(semester.encodedId, course.encodedId),
      await client.getQuizzes(semester.encodedId, course.encodedId),
      await client.getAnnouncements(semester.encodedId, course.encodedId),
    ];
    totalAssignments += assignments.length;

    console.log(`\n■ ${course.title}  [oc ${course.offeredCourseId}]`);
    console.log(`  ${assignments.length} assignments · ${notes.length} lecture weeks · ${quizzes.length} quizzes · ${announcements.length} announcements`);
    for (const a of assignments) {
      const open = a.actionText.toLowerCase().includes("submit") ? "OPEN  " : "closed";
      console.log(`  ${open} #${a.number.padEnd(3)} ${a.title.slice(0, 40).padEnd(40)} due ${fmtDeadline(a)}`);
    }
  }

  console.log(`\nDone: ${totalAssignments} assignments in ${((Date.now() - t0) / 1000).toFixed(1)}s. Nothing was submitted or changed.`);
}

main().catch((err) => {
  if (isPortalError(err)) {
    console.error(`\n✗ ${err.code}: ${err.message}`);
    if (Object.keys(err.details).length) console.error("  details:", JSON.stringify(err.details));
  } else {
    console.error("\n✗ Unexpected error:", err);
  }
  process.exit(1);
});
