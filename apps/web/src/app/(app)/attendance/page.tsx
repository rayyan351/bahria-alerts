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

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Your attendance</h1>
        <p className={styles.status}>
          {attendance.checkedAt ? (
            <>
              From your CMS, checked <strong>{ago(new Date(attendance.checkedAt), now)}</strong>. Bahria needs at least {attendance.minPercent}% in every course.
            </>
          ) : (
            <>
              Your first check runs <strong>{whenLabel(nextRound(now), now)}</strong>. Your attendance shows up after it.
            </>
          )}
        </p>
      </div>

      <AccountNotices status={status} what="Attendance updates are" />

      {attendance.courses.length > 0 ? (
        <>
          <Verdict attendance={attendance} />
          <ol className={styles.courses}>
            {attendance.courses.map((c, i) => (
              <CourseRow key={c.code} course={c} min={attendance.minPercent} index={i} />
            ))}
          </ol>
          <p className={styles.footnote}>
            Hours come from the CMS. Bahria Alerts only reads them, so if something looks wrong, check the CMS or ask your teacher.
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

/** One line in the margin, in a teacher's pen: is everything fine, or where to look. */
function Verdict({ attendance }: { attendance: Attendance }) {
  const { short, edge } = attendance.counts;
  const courses = (n: number) => (n === 1 ? "One course is" : `${n} courses are`);
  let text: string;
  let tone: string;
  if (short > 0) {
    text = `${courses(short)} below ${attendance.minPercent}%. Don't miss any more classes there.`;
    tone = styles.verdictBad!;
  } else if (edge > 0) {
    text = `${courses(edge)} close to ${attendance.minPercent}%. Try not to miss ${edge === 1 ? "it" : "them"}.`;
    tone = styles.verdictEdge!;
  } else {
    text = `Every course is above ${attendance.minPercent}%. Well done.`;
    tone = styles.verdictGood!;
  }
  return <p className={`hand ${styles.verdict} ${tone}`}>{text}</p>;
}

function advice(c: CourseAttendance, min: number): string {
  switch (c.state) {
    case "short":
      return `Below ${min}%. Attend the next ${formatHours(c.needHours)} without missing any to get back to ${min}%.`;
    case "edge":
      return c.canMissHours > 0
        ? `You can miss only ${formatHours(c.canMissHours)} more and stay at ${min}%.`
        : `You're right at ${min}%. Missing the next class takes you below.`;
    case "safe":
      return `You can miss ${formatHours(c.canMissHours)} more and still stay at ${min}% or above.`;
    default:
      return "No classes counted yet.";
  }
}

function CourseRow({ course: c, min, index }: { course: CourseAttendance; min: number; index: number }) {
  const presentShare = c.totalHours > 0 ? c.presentHours / c.totalHours : 0;
  const label = c.percent === null ? "No classes counted yet" : `${c.percent}% present. The minimum is ${min}%.`;
  return (
    <li className={`${styles.course} ${styles[c.state]}`} style={{ ["--i" as string]: Math.min(index, 8), ["--share" as string]: presentShare.toFixed(4), ["--min" as string]: min / 100 }}>
      <div className={styles.top}>
        <div className={styles.names}>
          <h2 className={styles.courseTitle}>{c.title}</h2>
          <p className={styles.code}>{c.code}</p>
        </div>
        <p className={styles.percent} aria-hidden="true">
          {c.percent === null ? "–" : c.percent}
          {c.percent !== null && <span className={styles.pct}>%</span>}
        </p>
      </div>

      <div className={styles.scale} role="img" aria-label={label}>
        <span className={styles.fill} />
        <span className={styles.minMark}>
          <span className={`hand ${styles.minLabel}`}>{min}%</span>
        </span>
      </div>

      <p className={styles.advice}>{advice(c, min)}</p>
      <p className={styles.hours}>
        {c.totalHours > 0 ? (
          <>
            Present {formatHours(c.presentHours)}, absent {formatHours(c.absentHours)}, out of {formatHours(c.totalHours)}.
          </>
        ) : (
          "Hours appear once teachers mark attendance."
        )}
      </p>
    </li>
  );
}
