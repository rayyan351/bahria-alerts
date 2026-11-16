import { formatHours } from "@bahria-alerts/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { Chowkidar } from "../../../components/Chowkidar";
import { nextRound } from "../../../lib/rounds";
import { ago, whenLabel } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { getAttendance, type Attendance, type CourseAttendance } from "../../../server/attendance";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import styles from "./attendance.module.css";

export const metadata: Metadata = { title: "Your attendance" };
export const dynamic = "force-dynamic";

export default async function AttendancePage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const [status, attendance] = await Promise.all([getAccountStatus(deps, session.userId), getAttendance(deps, session.userId)]);
  const allowedShare = 100 - attendance.minPercent;

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Your attendance</h1>
        <p className={styles.status}>
          {attendance.checkedAt ? (
            <>
              From your CMS, checked <strong>{ago(new Date(attendance.checkedAt), now)}</strong>.
            </>
          ) : (
            <>
              Your first check runs <strong>{whenLabel(nextRound(now), now)}</strong>. Your attendance shows up after it.
            </>
          )}{" "}
          You can miss up to {allowedShare}% of each course&apos;s classes over the {attendance.semesterWeeks}-week semester.
        </p>
      </div>

      <AccountNotices status={status} what="Attendance updates are" />

      {attendance.courses.length > 0 ? (
        <>
          <Verdict attendance={attendance} />
          <ol className={styles.courses}>
            {attendance.courses.map((c, i) => (
              <CourseRow key={c.code} course={c} index={i} />
            ))}
          </ol>
          <p className={styles.footnote}>
            How often each course meets comes from your CMS timetable, so a 3-hour-a-week course allows 12 hours (3 × {attendance.semesterWeeks} weeks × {allowedShare}%).
            Hours come from the CMS; if something looks wrong, check the CMS or ask your teacher.
          </p>
        </>
      ) : (
        <div className={styles.empty}>
          <div className={styles.emptyGuard} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={styles.emptyTitle}>No attendance yet.</p>
          <p className={styles.emptyText}>
            {attendance.checkedAt
              ? "Your CMS doesn't show any attendance this semester yet. It appears here once teachers mark it."
              : "The watchman reads your attendance from the CMS on his next round. Come back after it."}
          </p>
        </div>
      )}
    </>
  );
}

/** One line in the teacher's pen: is everything fine, or where to look. */
function Verdict({ attendance }: { attendance: Attendance }) {
  const { over, edge } = attendance.counts;
  const courses = (n: number) => (n === 1 ? "One course is" : `${n} courses are`);
  let text: string;
  let tone: string;
  if (over > 0) {
    text = `${courses(over)} past the limit for absences.`;
    tone = styles.verdictBad!;
  } else if (edge > 0) {
    text = `${courses(edge)} close to the limit. Try not to miss ${edge === 1 ? "it" : "them"}.`;
    tone = styles.verdictEdge!;
  } else if (attendance.counts.safe > 0) {
    text = "You're fine in every course. Well done.";
    tone = styles.verdictGood!;
  } else {
    return null;
  }
  return <p className={`hand ${styles.verdict} ${tone}`}>{text}</p>;
}

const classesText = (n: number | null) => (n === null ? "" : ` (${n} ${n === 1 ? "class" : "classes"})`);

function advice(c: CourseAttendance): string {
  const allowed = formatHours(c.allowedAbsentHours ?? 0);
  switch (c.state) {
    case "over":
      return `You've missed ${formatHours(c.absentHours)}, ${formatHours(c.overByHours ?? 0)} more than the ${allowed} allowed. Please check with your teacher.`;
    case "edge":
      return (c.leftHours ?? 0) > 0
        ? `Only ${formatHours(c.leftHours ?? 0)}${classesText(c.classesLeft)} left to miss this semester. Try not to miss any more.`
        : `You've used all ${allowed} you can miss. Don't miss any more classes.`;
    case "safe":
      return `You can still miss ${formatHours(c.leftHours ?? 0)}${classesText(c.classesLeft)} this semester.`;
    default:
      return "Hours you can still miss show up after your next check, which reads your timetable from the CMS.";
  }
}

function CourseRow({ course: c, index }: { course: CourseAttendance; index: number }) {
  const known = c.allowedAbsentHours !== null && c.allowedAbsentHours > 0;
  const used = known ? Math.min(1, c.absentHours / c.allowedAbsentHours!) : 0;
  const label = known
    ? `Missed ${formatHours(c.absentHours)} of ${formatHours(c.allowedAbsentHours!)} allowed.`
    : `Missed ${formatHours(c.absentHours)}. Allowance unknown.`;

  return (
    <li
      className={`${styles.course} ${styles[c.state]}`}
      style={{ ["--i" as string]: Math.min(index, 8), ["--used" as string]: used.toFixed(4), ["--ticks" as string]: known ? Math.min(c.allowedAbsentHours!, 40) : 10 }}
    >
      <div className={styles.top}>
        <div className={styles.names}>
          <h2 className={styles.courseTitle}>{c.title}</h2>
          <p className={styles.code}>{c.code}</p>
        </div>
        <p className={styles.big}>
          {c.state === "over" ? (
            <>
              <span className={styles.bigNum}>+{fmt(c.overByHours ?? 0)}</span>
              <span className={styles.bigUnit}>h over</span>
            </>
          ) : known ? (
            <>
              <span className={styles.bigNum}>{fmt(c.leftHours ?? 0)}</span>
              <span className={styles.bigUnit}>h left</span>
            </>
          ) : (
            <>
              <span className={styles.bigNum}>{c.percentSoFar ?? "–"}</span>
              <span className={styles.bigUnit}>{c.percentSoFar === null ? "" : "% so far"}</span>
            </>
          )}
        </p>
      </div>

      {known && (
        <div className={styles.scale} role="img" aria-label={label}>
          <span className={styles.fill} />
          <span className={`hand ${styles.limitLabel}`}>{fmt(c.allowedAbsentHours!)} h allowed</span>
        </div>
      )}

      <p className={styles.advice}>{advice(c)}</p>
      <p className={styles.hours}>
        {known && c.state !== "over" ? `Missed ${formatHours(c.absentHours)} of ${formatHours(c.allowedAbsentHours!)}. ` : ""}
        {c.percentSoFar !== null ? `Attended ${c.percentSoFar}% so far. ` : "No classes counted yet. "}
        {c.weeklyHours ? `Meets ${formatHours(c.weeklyHours)} a week${c.scheduleSource === "credits" ? " (estimated from credit hours)" : ""}.` : ""}
      </p>
    </li>
  );
}

const fmt = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
