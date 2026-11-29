"use client";

import { formatDeadline, formatHours } from "@bahria-alerts/core";
import Link from "next/link";
import { useState } from "react";
import ui from "../../../../components/ui.module.css";
import { api, ApiError } from "../../../../lib/api";
import { leftLabel } from "../../../../lib/tone";
import type { CourseAttendance } from "../../../../server/attendance";
import type { CourseAssignment, CourseDetail } from "../../../../server/courses";
import styles from "../courses.module.css";

/** One course: attendance ring, assignments, lecture notes and quizzes, and its alerts switch. */
export function CourseView({ course, attendance, now }: { course: CourseDetail; attendance: CourseAttendance | null; now: number }) {
  const latestWeek = course.lectures[0];
  const newLectures = course.lectures.filter((l) => l.isNew).length;
  return (
    <>
      <div className={`${styles.topBar} rise`}>
        <Link href="/courses" className={styles.back} aria-label="Back to courses">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5 8 12l7 7" />
          </svg>
        </Link>
        {attendance && <span className={ui.label}>{attendance.code}</span>}
      </div>

      <header className={`${styles.head} rise`} style={{ ["--i" as string]: 1 }}>
        <h1 className={styles.title}>{course.title}</h1>
        {attendance?.weeklyHours ? <p className={ui.pageSub}>Meets {formatHours(attendance.weeklyHours)} a week</p> : null}
      </header>

      {attendance && <AttendanceCard a={attendance} />}

      <section className={`${ui.section} rise`} style={{ ["--i" as string]: 3 }} aria-labelledby="assignments">
        <h2 id="assignments" className={ui.sectionTitle}>
          Assignments
        </h2>
        {course.assignments.length === 0 ? (
          <p className={`${ui.card} ${styles.none}`}>No assignments on the LMS yet.</p>
        ) : (
          <ul className={`${ui.card} ${ui.list}`}>
            {course.assignments.map((a) => (
              <AssignmentRow key={a.id} a={a} now={now} />
            ))}
          </ul>
        )}
      </section>

      <section className={`${ui.section} rise`} style={{ ["--i" as string]: 4 }} aria-labelledby="material">
        <h2 id="material" className={ui.sectionTitle}>
          Lecture notes
        </h2>
        <ul className={`${ui.card} ${ui.list}`}>
          <li>
            <div className={ui.row}>
              <span className={ui.rowMain}>
                <span className={ui.rowTitle}>{latestWeek ? `Week ${latestWeek.week}: ${latestWeek.title}` : "Nothing posted yet"}</span>
                <span className={ui.rowSub}>
                  {course.lectures.length} {course.lectures.length === 1 ? "week" : "weeks"} on the LMS
                  {course.quizzes.length > 0 ? `, ${course.quizzes.length} ${course.quizzes.length === 1 ? "quiz" : "quizzes"}` : ""}
                </span>
              </span>
              {newLectures > 0 && <span className={`${ui.pill} ${ui.pillBrand}`}>{newLectures} new</span>}
            </div>
          </li>
        </ul>
      </section>

      <MuteSwitch courseId={course.id} title={course.title} initialMuted={course.muted} />
    </>
  );
}

function AttendanceCard({ a }: { a: CourseAttendance }) {
  const pct = a.percentSoFar ?? 0;
  const r = 44;
  const circ = 2 * Math.PI * r;
  const chip = a.state === "over" ? `${formatHours(a.overByHours ?? 0)} over the limit` : a.leftHours !== null ? leftLabel(a.leftHours) : null;
  return (
    <section className={`${ui.card} ${styles.attendance} rise`} style={{ ["--i" as string]: 2 }} aria-label="Attendance">
      <svg className={styles.ring} viewBox="0 0 104 104" role="img" aria-label={`${a.percentSoFar ?? 0}% attended`}>
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#6d6bff" />
            <stop offset="100%" stopColor="#8a6cff" />
          </linearGradient>
        </defs>
        <circle cx="52" cy="52" r={r} className={styles.ringTrack} />
        <circle
          cx="52"
          cy="52"
          r={r}
          className={styles.ringValue}
          style={{ strokeDasharray: circ, ["--off" as string]: `${circ * (1 - Math.min(100, pct) / 100)}`, ["--full" as string]: `${circ}` }}
        />
        <text x="52" y="58" textAnchor="middle" className={styles.ringText}>
          {a.percentSoFar ?? "–"}%
        </text>
      </svg>
      <div className={styles.attText}>
        <p className={ui.rowTitle}>
          Attended {formatHours(a.presentHours)} of {formatHours(a.totalHours)}
        </p>
        <p className={ui.rowSub}>Missed {formatHours(a.absentHours)} so far</p>
        {chip && <span className={`${ui.pill} ${a.state === "over" ? ui.pillBad : ui.pillLemon}`}>{chip}</span>}
      </div>
    </section>
  );
}

function AssignmentRow({ a, now }: { a: CourseAssignment; now: number }) {
  const deadline = a.deadline ? new Date(a.deadline) : null;
  const open = deadline !== null && deadline.getTime() > now;
  const chip = a.submitted ? { text: "Submitted", cls: ui.pillGood } : open ? { text: "Open", cls: ui.pillBrand } : { text: "Closed", cls: undefined };
  return (
    <li>
      <div className={ui.row}>
        <span className={ui.rowMain}>
          <span className={`${ui.rowTitle} ${styles.titled}`}>
            {a.isNew && <span className={ui.newDot} aria-label="New" />}
            {a.title}
          </span>
          <span className={ui.rowSub}>
            {deadline ? `${open ? "Due" : "Closed"} ${formatDeadline(deadline)}` : "No deadline shown"}
            {a.hasSolution ? " · solution posted" : ""}
          </span>
        </span>
        <span className={`${ui.pill} ${chip.cls ?? ""}`}>{chip.text}</span>
      </div>
    </li>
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
    <section className={`${ui.section} rise`} style={{ ["--i" as string]: 5 }}>
      <div className={`${ui.card} ${ui.row}`}>
        <span className={ui.rowMain}>
          <span className={ui.rowTitle}>Alerts for this course</span>
          <span className={ui.rowSub}>{muted ? "Muted. Attendance and results still come." : "On"}</span>
        </span>
        <button type="button" role="switch" aria-checked={!muted} aria-label={`Alerts for ${title}`} className={ui.switch} onClick={toggle} />
      </div>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
