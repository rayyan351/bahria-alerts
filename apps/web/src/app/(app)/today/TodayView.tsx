"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Chowkidar } from "../../../components/Chowkidar";
import ui from "../../../components/ui.module.css";
import { ago, clockLabel } from "../../../lib/time";
import { attendanceTone, leftLabel, type Tone } from "../../../lib/tone";
import type { CourseAttendance } from "../../../server/attendance";
import type { Today, TodayClass } from "../../../server/today";
import styles from "./today.module.css";

export interface DueItem {
  courseId: string;
  course: string;
  title: string;
  deadline: string;
}

const PKT = 5 * 3_600_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const local = (ms: number) => new Date(ms + PKT);
const dateLabel = (ms: number) => {
  const l = local(ms);
  return `${WEEKDAYS[l.getUTCDay()]}, ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]}`;
};

/** "7 h 18 m", "40 m". */
function span(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${min % 60} m` : `${min} m`;
}

type Phase = "later" | "now" | "done";
const phaseOf = (c: TodayClass, now: number): Phase => (now < Date.parse(c.start) ? "later" : now < Date.parse(c.end) ? "now" : "done");
const TONE_CLASS: Record<Tone, string | undefined> = { bad: styles.bad, warn: styles.warn, ok: styles.ok };

/**
 * The day. Phases ("on now", "in 40 m") are worked out every 30 seconds; the data (new attendance
 * marks) is fetched again whenever the app comes back to the screen and every 5 minutes.
 */
export function TodayView({ data, attendance, due, enrollment }: { data: Today; attendance: CourseAttendance[]; due: DueItem[]; enrollment: string }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.parse(data.now));

  useEffect(() => {
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const refresh = window.setInterval(() => document.visibilityState === "visible" && router.refresh(), 5 * 60_000);
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      router.refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [router]);

  const byCode = new Map(attendance.map((a) => [a.code, a]));
  const current = data.today.find((c) => phaseOf(c, now) === "now");
  const upcoming = data.today.find((c) => phaseOf(c, now) === "later") ?? data.next?.classes[0];
  const nextCheck = data.nextCheckAt && Date.parse(data.nextCheckAt) > now ? new Date(data.nextCheckAt) : null;
  const initials = enrollment.replace(/\D/g, "").slice(-2) || "Me";

  return (
    <>
      <header className={`${styles.head} rise`}>
        <div>
          <p className={styles.date} suppressHydrationWarning>
            {dateLabel(now)}
          </p>
          <h1 className={ui.pageTitle}>Today</h1>
        </div>
        <Link href="/settings" className={styles.avatar} aria-label="Settings" title="Settings">
          {initials}
        </Link>
      </header>

      {!data.hasTimetable ? (
        <div className={`${ui.card} ${ui.empty} rise`} style={{ ["--i" as string]: 1 }}>
          <div className={ui.emptyArt} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={ui.emptyTitle}>Your timetable is on its way</p>
          <p className={ui.emptyText}>Your class times are read from the CMS on your next check{nextCheck ? `, at ${clockLabel(nextCheck)}` : ""}.</p>
        </div>
      ) : (
        <>
          {(current ?? upcoming) && <Hero c={(current ?? upcoming)!} live={Boolean(current)} now={now} att={byCode.get((current ?? upcoming)!.courseCode ?? "")} />}

          <section className={`${ui.section} rise`} style={{ ["--i" as string]: 2 }} aria-labelledby="schedule">
            <h2 id="schedule" className={ui.sectionTitle}>
              Schedule
            </h2>
            {data.today.length === 0 ? (
              <p className={`${ui.card} ${styles.none}`}>No classes today.</p>
            ) : (
              <ol className={`${ui.card} ${ui.list} ${styles.schedule}`}>
                {data.today.map((c) => (
                  <ClassRow key={c.start} c={c} phase={phaseOf(c, now)} att={byCode.get(c.courseCode ?? "")} />
                ))}
              </ol>
            )}
          </section>

          {due.length > 0 && (
            <section className={`${ui.section} rise`} style={{ ["--i" as string]: 3 }} aria-labelledby="due">
              <h2 id="due" className={ui.sectionTitle}>
                Due soon
              </h2>
              <ul className={`${ui.card} ${ui.list} ${styles.due}`}>
                {due.map((d, i) => {
                  const l = local(Date.parse(d.deadline));
                  return (
                    <li key={`${d.courseId}-${d.title}`}>
                      <Link href={`/courses/${d.courseId}`} className={ui.row}>
                        <span className={`${styles.dateTile} ${i === 0 ? styles.soonest : ""}`}>
                          <span className={styles.tileDay}>{l.getUTCDate()}</span>
                          <span className={styles.tileMonth}>{MONTHS[l.getUTCMonth()]!.slice(0, 3)}</span>
                        </span>
                        <span className={ui.rowMain}>
                          <span className={`${ui.rowTitle} ${ui.clamp2}`}>{d.title}</span>
                          <span className={`${ui.rowSub} ${ui.clip}`}>
                            {d.course} · {clockLabel(new Date(d.deadline))}
                          </span>
                        </span>
                        <Chevron />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {attendance.length > 0 && (
            <section className={`${ui.section} rise`} style={{ ["--i" as string]: 4 }} aria-labelledby="watch">
              <h2 id="watch" className={ui.sectionTitle}>
                Watch your attendance
              </h2>
              <div className={styles.watch}>
                {attendance.map((a) => {
                  const tone = attendanceTone(a.percentSoFar, a.leftHours, a.state === "over");
                  return (
                    <Link key={a.code} href="/attendance" className={`${ui.card} ${styles.watchCard} ${TONE_CLASS[tone]}`}>
                      <span className={styles.watchPct}>
                        {a.percentSoFar ?? "–"}
                        <small>%</small>
                      </span>
                      <span className={`${styles.watchCourse} ${ui.clamp2}`}>{a.title}</span>
                      <Bar pct={a.percentSoFar} />
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      <p className={ui.footnote} suppressHydrationWarning>
        {data.checkedAt ? `Checked ${ago(new Date(data.checkedAt), new Date(now))}` : "Not checked yet"}
        {nextCheck ? ` · next check ${clockLabel(nextCheck)}` : ""}
      </p>
    </>
  );
}

function Hero({ c, live, now, att }: { c: TodayClass; live: boolean; now: number; att: CourseAttendance | undefined }) {
  const start = Date.parse(c.start);
  const end = Date.parse(c.end);
  const left = att && att.state !== "over" && att.leftHours !== null ? leftLabel(att.leftHours) : att?.state === "over" ? "Over the limit" : null;
  return (
    <section className={`${styles.hero} rise`} style={{ ["--i" as string]: 1 }} aria-label={live ? "Class on now" : "Next class"}>
      <div className={styles.heroTop}>
        <span className={styles.heroPill}>{live ? "On now" : "Next class"}</span>
        <span className={styles.heroWhen} suppressHydrationWarning>
          {live ? `ends in ${span(end - now)}` : `in ${span(start - now)}`}
        </span>
      </div>
      <p className={styles.heroCourse}>{c.courseTitle}</p>
      <p className={styles.heroMeta}>
        {clockLabel(new Date(start))} – {clockLabel(new Date(end))}
        {c.room ? ` · ${c.room}` : ""}
      </p>
      <hr className={styles.heroRule} />
      <div className={styles.heroBottom}>
        <span>Attendance {att?.percentSoFar ?? "–"}%</span>
        {left && <span className={`${ui.pill} ${ui.pillLemon}`}>{left}</span>}
      </div>
    </section>
  );
}

function ClassRow({ c, phase, att }: { c: TodayClass; phase: Phase; att: CourseAttendance | undefined }) {
  const tone = att ? attendanceTone(att.percentSoFar, att.leftHours, att.state === "over") : "ok";
  const m = c.mark?.state;
  let chip: { text: string; cls: string | undefined };
  if (m === "present") chip = { text: "Present ✓", cls: ui.pillGood };
  else if (m === "absent") chip = { text: "Absent ✗", cls: ui.pillBad };
  else if (phase === "now") chip = { text: "On now", cls: ui.pillBrand };
  else if (att?.state === "over") chip = { text: "Over limit", cls: ui.pillBad };
  else if (att && att.leftHours !== null) chip = { text: leftLabel(att.leftHours), cls: tone === "bad" ? ui.pillBad : tone === "warn" ? ui.pillWarn : undefined };
  else chip = { text: phase === "done" ? "Not marked" : "Later", cls: undefined };
  return (
    <li className={phase === "done" ? styles.past : undefined}>
      <div className={ui.row}>
        <span className={styles.time}>
          <strong>{clockLabel(new Date(c.start))}</strong>
          <span>{clockLabel(new Date(c.end))}</span>
        </span>
        <span className={`${styles.rule} ${TONE_CLASS[tone]}`} aria-hidden="true" />
        <span className={ui.rowMain}>
          <span className={`${ui.rowTitle} ${ui.clamp2}`}>{c.courseTitle}</span>
          {c.room && <span className={ui.rowSub}>{c.room}</span>}
        </span>
        <span className={`${ui.pill} ${chip.cls ?? ""}`}>{chip.text}</span>
      </div>
    </li>
  );
}

/** A 6 px bar of attendance so far, with a black tick at 75%. */
export function Bar({ pct }: { pct: number | null }) {
  return (
    <span className={styles.bar} role="img" aria-label={pct === null ? "No classes counted yet" : `${pct}% attended`}>
      <span className={`${styles.fill} ${ui.grow}`} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
      <span className={styles.tick} />
    </span>
  );
}

function Chevron() {
  return (
    <svg className={ui.chevron} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}
