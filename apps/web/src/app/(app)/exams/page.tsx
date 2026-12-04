import { formatGpa } from "@bahria-alerts/core";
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
import { SavePlanButton } from "./SavePlanButton";

export const metadata: Metadata = { title: "Exams" };
export const dynamic = "force-dynamic";

export default async function ExamsPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const [status, exams] = await Promise.all([getAccountStatus(deps, session.userId), getExams(deps, session.userId)]);

  return (
    <>
      <header className={`${ui.pageHead} rise`}>
        <h1 className={ui.pageTitle}>Exams</h1>
      </header>

      <AccountNotices status={status} what="Exam updates are" />

      <Seating seating={exams.seating} now={now} />

      {exams.semesters.length > 0 ? (
        <>
          <section className={`${ui.card} ${styles.summary} rise`} style={{ ["--i" as string]: 2 }} aria-label="Your CGPA">
            <p className={ui.label}>CGPA</p>
            <p className={styles.big}>{exams.cgpa ? formatGpa(exams.cgpa.value) : "–"}</p>
            <p className={ui.rowSub}>{exams.cgpa ? `After ${exams.cgpa.after}, out of 4.00` : "Shows up once your first semester's result is posted"}</p>
          </section>

          <section className={`${ui.section} rise`} style={{ ["--i" as string]: 3 }} aria-labelledby="by-semester">
            <h2 id="by-semester" className={ui.sectionTitle}>
              By semester · newest first
            </h2>
            {exams.semesters.map((s) => (
              <SemesterCard key={s.label} s={s} />
            ))}
          </section>

          <p className={ui.footnote}>From your CMS Provisional Result page. Grades and GPAs here are provisional, exactly as the CMS shows them.</p>
        </>
      ) : (
        <div className={`${ui.card} ${ui.empty}`}>
          <div className={ui.emptyArt} aria-hidden="true">
            <BellMark />
          </div>
          <p className={ui.emptyTitle}>No results yet</p>
          <p className={ui.emptyText}>Your grades and GPA are read from the CMS on your next check, and show up here.</p>
        </div>
      )}
    </>
  );
}

function Seating({ seating, now }: { seating: Exams["seating"]; now: Date }) {
  if (!seating) return null;
  if (seating.state === "none") {
    return (
      <section id="seating" className={`${ui.card} ${styles.seatingQuiet} rise`} style={{ ["--i" as string]: 1 }} aria-label="Exam seating plan">
        <p className={ui.rowTitle}>No seating plan yet</p>
        <p className={ui.rowSub}>You&apos;ll get an alert the moment the CMS publishes yours. Looked {ago(new Date(seating.checkedAt), now)}.</p>
      </section>
    );
  }
  return (
    <section id="seating" className={`${ui.section} print-area rise`} style={{ ["--i" as string]: 1 }} aria-labelledby="seating-title">
      <div className={styles.seatingHead}>
        <h2 id="seating-title" className={ui.sectionTitle}>
          Exam seating plan
        </h2>
        <div className={`${styles.actions} no-print`}>
          {seating.tables.length > 0 ? <SavePlanButton /> : null}
          <a className={`${ui.btn} ${ui.small}`} href={CMS_LOGIN_URL} target="_blank" rel="noopener noreferrer">
            Open the CMS
          </a>
        </div>
      </div>
      {seating.tables.length > 0 ? (
        seating.tables.map((t, i) => <PlanTable key={`${t.caption ?? ""}-${i}`} t={t} />)
      ) : (
        <div className={`${ui.card} ${ui.cardPad}`}>
          <p className={ui.rowTitle}>Your plan is out</p>
          <p className={ui.rowSub}>We couldn&apos;t lay it out here, so open it on the CMS: Exams, then Exam Seating Plan.</p>
        </div>
      )}
      <p className={ui.footnote}>
        As your CMS showed it {seating.publishedAt ? `since ${ago(new Date(seating.publishedAt), now)}` : ""}, checked {ago(new Date(seating.checkedAt), now)}. Always confirm on
        the notice board on the day.
      </p>
    </section>
  );
}

function PlanTable({ t }: { t: SeatingPlanTable }) {
  return (
    <div className={`${ui.card} ${styles.tableCard}`}>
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

function SemesterCard({ s }: { s: ResultSemester }) {
  const posted = s.gpa !== null;
  return (
    <div className={`${ui.card} ${styles.semester}`}>
      <div className={styles.semesterTop}>
        <span className={ui.rowTitle}>{s.label}</span>
        <span className={`${ui.pill} ${posted ? ui.pillBrand : ""}`}>{posted ? `GPA ${formatGpa(s.gpa!)}` : "Not posted yet"}</span>
      </div>
      {s.courses.length > 0 ? (
        <ol className={styles.courses}>
          {s.courses.map((c, i) => (
            <li key={`${c.code}-${i}`} className={styles.courseRow}>
              <span className={`${ui.rowSub} ${ui.clamp2}`}>
                {c.title}
                {c.creditHours ? <span className={styles.credits}> · {c.creditHours} cr</span> : null}
              </span>
              <span className={c.grade ? styles.grade : styles.gradeWaiting}>{c.grade ?? "–"}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {s.cgpa !== null ? <p className={ui.rowSub}>CGPA after this semester: {formatGpa(s.cgpa)}</p> : null}
    </div>
  );
}
