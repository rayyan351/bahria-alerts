import { formatHours } from "@bahria-alerts/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { Chowkidar } from "../../../components/Chowkidar";
import ui from "../../../components/ui.module.css";
import { nextRound } from "../../../lib/rounds";
import { ago, whenLabel } from "../../../lib/time";
import { attendanceTone, leftLabel, type Tone } from "../../../lib/tone";
import { getAccountStatus } from "../../../server/account";
import { getAttendance, type CourseAttendance } from "../../../server/attendance";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import styles from "./attendance.module.css";

export const metadata: Metadata = { title: "Attendance" };
export const dynamic = "force-dynamic";

const TONE_TEXT: Record<Tone, string | undefined> = { bad: styles.bad, warn: styles.warn, ok: styles.ok };
const TONE_CHIP: Record<Tone, string | undefined> = { bad: ui.pillBad, warn: ui.pillWarn, ok: ui.pillBrand };

export default async function AttendancePage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const [status, attendance] = await Promise.all([getAccountStatus(deps, session.userId), getAttendance(deps, session.userId)]);
  const courses = attendance.courses;

  const present = courses.reduce((n, c) => n + c.presentHours, 0);
  const total = courses.reduce((n, c) => n + c.totalHours, 0);
  const overall = total > 0 ? Math.floor((present / total) * 1000) / 10 : null;
  const under = courses.filter((c) => c.percentSoFar !== null && c.percentSoFar < attendance.minPercent).length;

  return (
    <>
      <header className={`${ui.pageHead} rise`}>
        <h1 className={ui.pageTitle}>Attendance</h1>
      </header>

      <AccountNotices status={status} what="Attendance updates are" />

      {courses.length > 0 ? (
        <>
          <section className={`${ui.card} ${styles.summary} rise`} style={{ ["--i" as string]: 1 }} aria-label="Overall attendance">
            <div className={styles.summaryTop}>
              <div>
                <p className={ui.label}>Overall</p>
                <p className={styles.big}>
                  {overall ?? "–"}
                  <small>%</small>
                </p>
              </div>
              {under > 0 ? (
                <span className={`${ui.pill} ${ui.pillBad}`}>
                  {under} {under === 1 ? "course" : "courses"} under {attendance.minPercent}%
                </span>
              ) : (
                <span className={`${ui.pill} ${ui.pillGood}`}>All above {attendance.minPercent}%</span>
              )}
            </div>
            <span className={styles.track}>
              <span className={`${styles.gradient} ${ui.grow}`} style={{ width: `${overall ?? 0}%` }} />
            </span>
            <p className={ui.rowSub}>
              {formatHours(present)} of {formatHours(total)} attended
              {attendance.checkedAt ? ` · updated ${ago(new Date(attendance.checkedAt), now)}` : ""}
            </p>
          </section>

          <section className={`${ui.section} rise`} style={{ ["--i" as string]: 2 }} aria-labelledby="by-course">
            <h2 id="by-course" className={ui.sectionTitle}>
              By course · riskiest first
            </h2>
            <ol className={`${ui.card} ${ui.list}`}>
              {courses.map((c) => (
                <CourseRow key={c.code} c={c} />
              ))}
            </ol>
          </section>

          <p className={ui.footnote}>
            You can miss {100 - attendance.minPercent}% of each course&apos;s hours over the {attendance.semesterWeeks}-week semester: a course that meets 3 hours
            a week allows 12.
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
              : `Your attendance is read from the CMS on your first check, ${whenLabel(nextRound(now), now)}.`}
          </p>
        </div>
      )}
    </>
  );
}

function CourseRow({ c }: { c: CourseAttendance }) {
  const over = c.state === "over";
  const tone = attendanceTone(c.percentSoFar, c.leftHours, over);
  const pct = c.percentSoFar;
  const chip = over ? `${formatHours(c.overByHours ?? 0)} over` : c.leftHours !== null ? leftLabel(c.leftHours) : "Allowance not known yet";
  return (
    <li>
      <div className={styles.course}>
        <div className={styles.courseTop}>
          <span className={`${ui.rowTitle} ${ui.clamp2}`}>{c.title}</span>
          <span className={`${styles.pct} ${TONE_TEXT[tone]}`}>{pct === null ? "–" : `${pct}%`}</span>
        </div>
        <span className={`${styles.bar} ${TONE_TEXT[tone]}`} role="img" aria-label={pct === null ? "No classes counted yet" : `${pct}% attended`}>
          <span className={`${styles.fill} ${ui.grow}`} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
          <span className={styles.tick} />
        </span>
        <div className={styles.courseBottom}>
          <span className={ui.rowSub}>
            Missed {formatHours(c.absentHours)}
            {c.allowedAbsentHours ? ` of ${formatHours(c.allowedAbsentHours)}` : ""}
          </span>
          <span className={`${ui.pill} ${TONE_CHIP[tone]}`}>{chip}</span>
        </div>
      </div>
    </li>
  );
}
