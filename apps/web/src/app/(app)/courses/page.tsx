import { formatDeadline } from "@bahria-alerts/core";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Chowkidar } from "../../../components/Chowkidar";
import { Glyph } from "../../../components/Glyph";
import ui from "../../../components/ui.module.css";
import { nextRound } from "../../../lib/rounds";
import { whenLabel } from "../../../lib/time";
import { getCourses } from "../../../server/courses";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { Chevron } from "./Chevron";
import styles from "./courses.module.css";

export const metadata: Metadata = { title: "Courses" };
export const dynamic = "force-dynamic";

export default async function CoursesPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const courses = await getCourses(deps, session.userId);
  const due = courses.reduce((n, c) => n + c.openAssignments, 0);

  return (
    <>
      <header className={ui.pageHead}>
        <h1 className={ui.pageTitle}>Courses</h1>
        <p className={ui.pageSub}>
          {courses.length === 0
            ? "Found from your own LMS."
            : due === 0
              ? "No assignments due right now."
              : `${due} ${due === 1 ? "assignment" : "assignments"} due across your courses.`}
        </p>
      </header>

      {courses.length > 0 ? (
        <ul className={`${ui.card} ${ui.list}`}>
          {courses.map((c) => (
            <li key={c.id}>
              <Link href={`/courses/${c.id}`} className={ui.row}>
                <span className={`${ui.well} ${c.muted ? ui.wellQuiet : ""}`}>
                  <Glyph name="lecture" size={20} />
                </span>
                <span className={ui.rowMain}>
                  <span className={`${ui.rowTitle} ${ui.clamp2}`}>{c.title}</span>
                  <span className={`${ui.rowSub} ${ui.clamp2}`}>
                    {c.nextDeadline ? `${c.openAssignments} due. Next ${formatDeadline(new Date(c.nextDeadline))}` : "Nothing due"}
                  </span>
                </span>
                {c.muted ? (
                  <span className={ui.pill}>Muted</span>
                ) : (
                  c.newItems > 0 && <span className={`${ui.pill} ${ui.pillBrand}`}>{c.newItems} new</span>
                )}
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className={`${ui.card} ${ui.empty}`}>
          <div className={ui.emptyArt} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={ui.emptyTitle}>Your courses are on their way</p>
          <p className={ui.emptyText}>They&apos;re found from your own LMS on your first check, {whenLabel(nextRound(now), now)}.</p>
        </div>
      )}
      {courses.length > 0 && <p className={`${ui.footnote} ${styles.center}`}>As your LMS showed them on the last check. New means added in the last 3 days.</p>}
    </>
  );
}
