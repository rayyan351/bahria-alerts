"use client";

import { formatDeadline, formatTimeLeft } from "@bahria-alerts/core";
import Link from "next/link";
import { useId, useState } from "react";
import ui from "../../../../components/ui.module.css";
import { api, ApiError } from "../../../../lib/api";
import type { CourseAssignment, CourseDetail, CourseLecture, CourseQuiz } from "../../../../server/courses";
import { Chevron } from "../Chevron";
import styles from "../courses.module.css";

type Tab = "assignments" | "lectures" | "quizzes";
const DAY = 86_400_000;

/**
 * One course: its alerts switch, then its assignments, lecture notes and quizzes in three tabs.
 * Opens on the tab most likely wanted: assignments if any are open, else lecture notes.
 */
export function CourseView({ course, now }: { course: CourseDetail; now: number }) {
  const anyOpen = course.assignments.some((a) => a.deadline && Date.parse(a.deadline) > now);
  const [tab, setTab] = useState<Tab>(anyOpen || course.lectures.length === 0 ? "assignments" : "lectures");
  const id = useId();
  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "assignments", label: "Assignments", count: course.assignments.length },
    { key: "lectures", label: "Lectures", count: course.lectures.length },
    { key: "quizzes", label: "Quizzes", count: course.quizzes.length },
  ];

  return (
    <>
      <Link href="/courses" className={styles.back}>
        <Chevron back />
        Courses
      </Link>
      <header className={ui.pageHead}>
        <h1 className={`${ui.pageTitle} ${styles.courseTitle}`}>{course.title}</h1>
      </header>

      <MuteSwitch courseId={course.id} title={course.title} initialMuted={course.muted} />

      <div className={styles.tabs} role="tablist" aria-label="What this course has">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${id}-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`${id}-panel`}
            className={styles.tab}
            onClick={() => setTab(t.key)}
          >
            {t.label}
            <span className={styles.count}>{t.count}</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className={styles.panel} key={tab}>
        {tab === "assignments" && <Assignments list={course.assignments} now={now} />}
        {tab === "lectures" && <Lectures list={course.lectures} />}
        {tab === "quizzes" && <Quizzes list={course.quizzes} />}
      </div>
    </>
  );
}

function MuteSwitch({ courseId, title, initialMuted }: { courseId: string; title: string; initialMuted: boolean }) {
  const [muted, setMuted] = useState(initialMuted);
  const [error, setError] = useState<string | null>(null);
  async function toggle() {
    const next = !muted;
    setError(null);
    setMuted(next);
    try {
      await api(`/api/courses/${courseId}`, { method: "PATCH", body: { muted: next } });
    } catch (err) {
      setMuted(!next);
      setError(err instanceof ApiError ? err.message : "Couldn't change that. Try again.");
    }
  }
  return (
    <>
      <div className={`${ui.card} ${ui.row} ${styles.mute}`}>
        <span className={ui.rowMain}>
          <span className={ui.rowTitle}>Alerts for this course</span>
          <span className={ui.rowSub}>{muted ? "Muted. Your attendance and results still come." : "New assignments, lecture notes, deadlines and reminders."}</span>
        </span>
        <button type="button" role="switch" aria-checked={!muted} aria-label={`Alerts for ${title}`} className={ui.switch} onClick={toggle} />
      </div>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Empty({ text }: { text: string }) {
  return <p className={`${ui.card} ${styles.none}`}>{text}</p>;
}

function Assignments({ list, now }: { list: CourseAssignment[]; now: number }) {
  if (list.length === 0) return <Empty text="No assignments on the LMS for this course yet." />;
  return (
    <ul className={`${ui.card} ${ui.list}`}>
      {list.map((a) => {
        const deadline = a.deadline ? new Date(a.deadline) : null;
        const open = deadline !== null && deadline.getTime() > now;
        let pill: { text: string; cls: string | undefined };
        if (a.submitted) pill = { text: "Submitted ✓", cls: ui.pillGood };
        else if (open && deadline!.getTime() - now < DAY) pill = { text: "Due soon", cls: ui.pillWarn };
        else if (open) pill = { text: "Open", cls: ui.pillBrand };
        else pill = { text: "Closed", cls: undefined };
        const when = deadline
          ? open
            ? `Due ${formatDeadline(deadline)} (${formatTimeLeft(deadline, new Date(now))})`
            : `Closed ${formatDeadline(deadline)}`
          : "No deadline shown";
        return (
          <li key={a.id}>
            <div className={ui.row}>
              <span className={ui.rowMain}>
                <span className={`${ui.rowTitle} ${styles.titled}`}>
                  {a.isNew && <span className={ui.newDot} title="New" aria-label="New" />}
                  {a.title}
                </span>
                <span className={ui.rowSub}>
                  {when}
                  {a.extended ? ". Extended" : ""}
                  {a.hasSolution ? ". Solution posted" : ""}
                </span>
              </span>
              <span className={`${ui.pill} ${pill.cls ?? ""}`}>{pill.text}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Lectures({ list }: { list: CourseLecture[] }) {
  if (list.length === 0) return <Empty text="No lecture notes on the LMS for this course yet." />;
  return (
    <ul className={`${ui.card} ${ui.list}`}>
      {list.map((l) => {
        const parts = [l.files !== null ? `${l.files} ${l.files === 1 ? "file" : "files"}` : null, l.videos > 0 ? `${l.videos} ${l.videos === 1 ? "video" : "videos"}` : null].filter(Boolean);
        return (
          <li key={l.id}>
            <div className={ui.row}>
              <span className={styles.week}>
                <span className={styles.weekLabel}>Week</span>
                {l.week || "–"}
              </span>
              <span className={ui.rowMain}>
                <span className={`${ui.rowTitle} ${styles.titled}`}>
                  {l.isNew && <span className={ui.newDot} title="New" aria-label="New" />}
                  {l.title}
                </span>
                {parts.length > 0 && <span className={ui.rowSub}>{parts.join(", ")}</span>}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Quizzes({ list }: { list: CourseQuiz[] }) {
  if (list.length === 0) return <Empty text="No quizzes on the LMS for this course yet." />;
  return (
    <ul className={`${ui.card} ${ui.list}`}>
      {list.map((q) => (
        <li key={q.id}>
          <div className={ui.row}>
            <span className={ui.rowMain}>
              <span className={`${ui.rowTitle} ${styles.titled}`}>
                {q.isNew && <span className={ui.newDot} title="New" aria-label="New" />}
                {q.title}
              </span>
              <span className={ui.rowSub}>{q.hasSolution ? "Solution posted" : q.hasFile ? "Quiz file posted" : "Nothing posted yet"}</span>
            </span>
            {q.hasSolution && <span className={`${ui.pill} ${ui.pillGood}`}>Solution</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
