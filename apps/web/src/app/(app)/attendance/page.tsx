import { formatHours } from "@bahria-alerts/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { Chowkidar } from "../../../components/Chowkidar";
import { Glyph } from "../../../components/Glyph";
import ui from "../../../components/ui.module.css";
import { nextRound } from "../../../lib/rounds";
import { ago, whenLabel } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { getAttendance, type Attendance, type CourseAttendance } from "../../../server/attendance";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import styles from "./attendance.module.css";

export const metadata: Metadata = { title: "Attendance" };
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
      <header className={ui.pageHead}>
        <h1 className={ui.pageTitle}>Attendance</h1>
        <p className={ui.pageSub}>
          {attendance.checkedAt ? `Checked ${ago(new Date(attendance.checkedAt), now)}.` : `Your first check runs ${whenLabel(nextRound(now), now)}.`} You can miss{" "}
          {allowedShare}% of each course over the semester.
        </p>
      </header>

      <AccountNotices status={status} what="Attendance updates are" />

      {attendance.courses.length > 0 ? (
        <>
          <Verdict attendance={attendance} />
          <section className={ui.section} aria-labelledby="courses">
            <h2 id="courses" className={ui.sectionTitle}>
              Hours you can still miss
            </h2>
            <ol className={`${ui.card} ${ui.list}`}>
              {attendance.courses.map((c) => (
                <CourseRow key={c.code} course={c} />
              ))}
            </ol>
          </section>
          <p className={ui.footnote}>
            A course that meets 3 hours a week allows 12 hours of absence (3 × {attendance.semesterWeeks} weeks × {allowedShare}%). Class times come from your CMS
            timetable and hours from the CMS; if something looks wrong, check there or ask your teacher.
          </p>
        </>
      ) : (
        <div className={`${ui.card} ${ui.empty}`}>
          <div className={ui.emptyArt} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={ui.emptyTitle}>No attendance yet</p>
          <p className={ui.emptyText}>
            {attendance.checkedAt
              ? "Your CMS doesn't show any attendance this semester yet. It appears here once teachers mark it."
              : "Your attendance is read from the CMS on your first check. Come back after it."}
          </p>
        </div>
      )}
    </>
  );
}

/** One line at the top: is everything fine, or where to look. */
function Verdict({ attendance }: { attendance: Attendance }) {
  const { over, edge, safe } = attendance.counts;
  const names = (state: CourseAttendance["state"]) => attendance.courses.filter((c) => c.state === state).map((c) => c.title);
  const list = (t: string[]) => (t.length <= 2 ? t.join(" and ") : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`);
  const courses = (n: number) => (n === 1 ? "1 course" : `${n} courses`);

  let title: string;
  let text: string;
  let tone: string;
  let glyph: "urgent" | "reminder" | "present";
  if (over > 0) {
    title = `${courses(over)} past the absence limit`;
    text = `${list(names("over"))}. Please check with your teacher.`;
    tone = ui.wellBad!;
    glyph = "urgent";
  } else if (edge > 0) {
    title = `${courses(edge)} close to the limit`;
    text = `Try not to miss ${list(names("edge"))}.`;
    tone = ui.wellWarn!;
    glyph = "reminder";
  } else if (safe > 0) {
    title = "You're fine in every course";
    text = "Keep it up.";
    tone = ui.wellGood!;
    glyph = "present";
  } else {
    return null;
  }
  return (
    <div className={`${ui.card} ${styles.verdict}`}>
      <span className={`${ui.well} ${tone}`}>
        <Glyph name={glyph} size={22} />
      </span>
      <div>
        <p className={styles.verdictTitle}>{title}</p>
        <p className={ui.rowSub}>{text}</p>
      </div>
    </div>
  );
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

const fmt = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

function CourseRow({ course: c }: { course: CourseAttendance }) {
  const known = c.allowedAbsentHours !== null && c.allowedAbsentHours > 0;
  const used = known ? Math.min(1, c.absentHours / c.allowedAbsentHours!) : 0;
  return (
    <li>
      <details className={styles.course}>
        <summary className={`${ui.row} ${styles.summary}`}>
          <span className={ui.rowMain}>
            <span className={`${ui.rowTitle} ${ui.clamp2}`}>{c.title}</span>
            {known ? (
              <span className={`${styles.meter} ${styles[c.state]}`} role="img" aria-label={`Missed ${formatHours(c.absentHours)} of ${formatHours(c.allowedAbsentHours!)} allowed`}>
                <span style={{ transform: `scaleX(${used.toFixed(4)})` }} />
              </span>
            ) : (
              <span className={ui.rowSub}>Allowance not known yet</span>
            )}
          </span>
          <span className={`${styles.big} ${styles[c.state]}`}>
            {c.state === "over" ? (
              <>
                <span className={styles.num}>+{fmt(c.overByHours ?? 0)} h</span>
                <span className={styles.unit}>over</span>
              </>
            ) : known ? (
              <>
                <span className={styles.num}>{fmt(c.leftHours ?? 0)} h</span>
                <span className={styles.unit}>left</span>
              </>
            ) : (
              <>
                <span className={styles.num}>{c.percentSoFar ?? "–"}%</span>
                <span className={styles.unit}>so far</span>
              </>
            )}
          </span>
        </summary>
        <div className={styles.more}>
          <p className={styles.advice}>{advice(c)}</p>
          <p>
            {known && c.state !== "over" ? `Missed ${formatHours(c.absentHours)} of ${formatHours(c.allowedAbsentHours!)}. ` : ""}
            {c.percentSoFar !== null ? `Attended ${c.percentSoFar}% so far. ` : "No classes counted yet. "}
            {c.weeklyHours ? `Meets ${formatHours(c.weeklyHours)} a week${c.scheduleSource === "credits" ? " (estimated from credit hours)" : ""}. ` : ""}
            Course code {c.code}.
          </p>
        </div>
      </details>
    </li>
  );
}
