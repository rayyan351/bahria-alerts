import { formatGpa, isScheduled, paperIsOver, type ExamPaper } from "@bahria-alerts/core";
import { CMS_LOGIN_URL } from "@bahria-alerts/portal-client";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { BellMark } from "../../../components/BellMark";
import ui from "../../../components/ui.module.css";
import { ago } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { getDeps } from "../../../server/deps";
import { getExams, type Exams, type ResultSemester, type SeatingPlanTable } from "../../../server/exams";
import { pageSession } from "../../../server/page-session";
import styles from "./exams.module.css";
import { Papers } from "./Papers";
import { SavePlanButton } from "./SavePlanButton";
import { Semesters, type SemesterView } from "./Semesters";

export const metadata: Metadata = { title: "Exams" };
export const dynamic = "force-dynamic";

/*
 * Exams: a quiet status line for the seating plan (or the plan itself, as the one highlighted block),
 * the CGPA as the only card, then every semester in one list that opens row by row.
 */
export default async function ExamsPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const [status, exams] = await Promise.all([getAccountStatus(deps, session.userId), getExams(deps, session.userId)]);
  const seating = exams.seating;

  return (
    <>
      <header className={`${ui.pageHead} ${styles.head} rise`}>
        <h1 className={ui.pageTitle}>Exams</h1>
        {seating ? <p className={styles.status}>{statusLine(seating, now)}</p> : null}
      </header>

      <AccountNotices status={status} what="Exam updates are" />

      {seating?.state === "published" ? <SeatingPlan seating={seating} now={now} /> : null}

      {exams.semesters.length > 0 ? (
        <>
          {/* Once the seating plan is out it leads the page, and the CGPA steps back to a slim bar. */}
          <Cgpa exams={exams} compact={seating?.state === "published"} />
          <Semesters semesters={exams.semesters.map(semesterView)} />
        </>
      ) : (
        <div className={`${ui.card} ${ui.empty} ${styles.block}`}>
          <div className={ui.emptyArt} aria-hidden="true">
            <BellMark />
          </div>
          <p className={ui.emptyTitle}>No results yet</p>
          <p className={ui.emptyText}>Your grades and GPA are read from the CMS on your next check, and show up here.</p>
        </div>
      )}

      {exams.community ? <Community community={exams.community} now={now} /> : null}
    </>
  );
}

/* ---------- Community service: the total, then each credited activity ---------- */

const hours = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;
const dayMonthYear = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Community({ community, now }: { community: NonNullable<Exams["community"]>; now: Date }) {
  return (
    <section id="community" className={`${styles.block} rise`} style={{ ["--i" as string]: 3 }} aria-labelledby="community-title">
      <div className={styles.communityHead}>
        <h2 id="community-title" className={styles.heading}>
          Community service
        </h2>
        <p className={styles.communityTotal}>
          <span className={styles.barNumber}>{hours(community.totalHours)}</span> <span className={styles.muted}>credited</span>
        </p>
      </div>
      {community.activities.length > 0 ? (
        <ul className={`${ui.card} ${styles.activities}`}>
          {community.activities.map((a, i) => (
            <li key={`${a.semester}-${a.organization}-${i}`} className={styles.activity}>
              <span className={styles.courseName}>{a.organization}</span>
              <span className={styles.courseCredits}>
                {[a.jobTitle, a.semester, a.completedOn ? dayMonthYear(a.completedOn) : null].filter(Boolean).join(" · ")}
              </span>
              <span className={styles.grade}>{hours(a.hours)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>No hours credited yet. You&apos;ll get an alert when some are.</p>
      )}
      <p className={`${styles.muted} ${styles.communityNote}`}>As your CMS shows them, checked {ago(new Date(community.checkedAt), now)}.</p>
    </section>
  );
}

function statusLine(seating: NonNullable<Exams["seating"]>, now: Date): string {
  const checked = `checked ${ago(new Date(seating.checkedAt), now)}`;
  return seating.state === "published"
    ? `Your exam seating plan is out, ${checked}`
    : `No seating plan yet, you’ll get an alert when it’s published, ${checked}`;
}

/** What the semester list shows, worded here so the client gets plain strings. */
function semesterView(s: ResultSemester): SemesterView {
  return {
    label: s.label,
    gpa: s.gpa !== null ? formatGpa(s.gpa) : null,
    cgpa: s.cgpa !== null ? formatGpa(s.cgpa) : null,
    courses: s.courses.map((c) => ({ title: c.title, credits: c.creditHours, grade: c.grade })),
  };
}

/* ---------- CGPA: the only card ---------- */

/** Credit hours of every graded course, or null when any graded course's credits aren't known (never a guess). */
function gradedCredits(semesters: ResultSemester[]): number | null {
  const graded = semesters.flatMap((s) => s.courses).filter((c) => c.grade !== null);
  if (graded.length === 0 || graded.some((c) => c.creditHours === null)) return null;
  return graded.reduce((sum, c) => sum + (c.creditHours ?? 0), 0);
}

function Cgpa({ exams, compact }: { exams: Exams; compact: boolean }) {
  const latest = exams.semesters.find((s) => s.gpa !== null);
  const credits = gradedCredits(exams.semesters);
  if (compact) {
    // Phrases never break inside ("Spring-2026", "53 credits"); lines wrap only between them.
    const stats = [latest ? `${latest.label} GPA ${formatGpa(latest.gpa!)}` : null, credits !== null ? `${credits} credits` : null].filter((x): x is string => x !== null);
    return (
      <section className={`${styles.cgpaBar} ${styles.blockTight} rise`} style={{ ["--i" as string]: 2 }} aria-label="Your CGPA">
        <p className={styles.barValue}>
          <span className={ui.label}>CGPA</span>
          <span className={styles.barNumber}>{exams.cgpa ? formatGpa(exams.cgpa.value) : "–"}</span>
        </p>
        <p className={styles.barDetails}>
          <span>
            {exams.cgpa ? (
              <>
                out of 4.00, <span className={styles.nowrap}>after {exams.cgpa.after}</span>
              </>
            ) : (
              "Shows up once a result is posted"
            )}
          </span>
          {stats.length > 0 ? (
            <span>
              {stats.map((t, i) => (
                <span key={t}>
                  {i > 0 ? " · " : null}
                  <span className={styles.nowrap}>{t}</span>
                </span>
              ))}
            </span>
          ) : null}
        </p>
      </section>
    );
  }
  return (
    <section className={`${ui.card} ${styles.cgpa} ${styles.block} rise`} style={{ ["--i" as string]: 2 }} aria-label="Your CGPA">
      <p className={ui.label}>CGPA</p>
      <p className={styles.big}>{exams.cgpa ? formatGpa(exams.cgpa.value) : "–"}</p>
      <p className={styles.muted}>{exams.cgpa ? `out of 4.00, after ${exams.cgpa.after}` : "Shows up once your first semester’s result is posted"}</p>
      {latest || credits !== null ? (
        <dl className={styles.stats}>
          {latest ? (
            <div className={styles.stat}>
              <dt>{latest.label} GPA</dt>
              <dd>{formatGpa(latest.gpa!)}</dd>
            </div>
          ) : null}
          {credits !== null ? (
            <div className={styles.stat}>
              <dt>Graded credits</dt>
              <dd>{credits}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}

/* ---------- The seating plan, once it is out ---------- */

function SeatingPlan({ seating, now }: { seating: NonNullable<Exams["seating"]>; now: Date }) {
  const { papers, tables } = seating;
  return (
    <section id="seating" className={`${styles.plan} ${styles.block} print-area rise`} style={{ ["--i" as string]: 1 }} aria-labelledby="seating-title">
      <div className={styles.planHead}>
        <div>
          <p className={styles.planKicker}>{seating.exam ?? "Exam seating plan"}</p>
          <h2 id="seating-title" className={styles.planTitle}>
            {papers ? planTitle(papers, now) : "Your rooms and seats"}
          </h2>
        </div>
        <div className={`${styles.actions} no-print`}>
          {papers || tables.length > 0 ? <SavePlanButton /> : null}
          <a className={`${ui.btn} ${ui.small}`} href={CMS_LOGIN_URL} target="_blank" rel="noopener noreferrer">
            Open the CMS
          </a>
        </div>
      </div>
      {papers ? (
        <Papers papers={papers} now={now} />
      ) : tables.length > 0 ? (
        tables.map((t, i) => <PlanTable key={`${t.caption ?? ""}-${i}`} t={t} />)
      ) : (
        <p className={styles.muted}>We couldn&apos;t lay your plan out here. Open it on the CMS: Exams, then Exam Seating Plan.</p>
      )}
      <p className={styles.planNote}>Read from your CMS {ago(new Date(seating.checkedAt), now)}. Rooms can still change: you&apos;ll get an alert, but check the notice board on the day.</p>
    </section>
  );
}

function planTitle(papers: ExamPaper[], now: Date): string {
  const mine = papers.filter(isScheduled);
  const left = mine.filter((p) => !paperIsOver(p, now)).length;
  if (left === 0) return "All papers done";
  return left < mine.length ? `${left} of ${mine.length} papers left` : `${left} ${left === 1 ? "paper" : "papers"}`;
}

/** A plan in a layout we don't know yet, exactly as the CMS has it. */
function PlanTable({ t }: { t: SeatingPlanTable }) {
  return (
    <div className={styles.planTable}>
      {t.caption ? <p className={styles.caption}>{t.caption}</p> : null}
      <div className={styles.scroll}>
        <table className={styles.table}>
          {t.headers.length > 0 ? (
            <thead>
              <tr>
                {t.headers.map((h, i) => (
                  <th key={i} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {t.rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
