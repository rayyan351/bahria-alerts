"use client";

import { formatHours } from "@bahria-alerts/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Chowkidar } from "../../../components/Chowkidar";
import { ago, clockLabel } from "../../../lib/time";
import type { Today, TodayClass } from "../../../server/today";
import styles from "./today.module.css";

const PKT = 5 * 3_600_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dateLabel = (d: Date) => {
  const l = new Date(d.getTime() + PKT);
  return `${WEEKDAYS[l.getUTCDay()]}, ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]}`;
};
const weekday = (d: Date) => WEEKDAYS[new Date(d.getTime() + PKT).getUTCDay()]!;

/** "in 40 min", "in 2 h 10 min". */
function until(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `in ${h} h${m ? ` ${m} min` : ""}`;
}

type Phase = "later" | "now" | "done";
const phaseOf = (c: TodayClass, now: number): Phase => (now < Date.parse(c.start) ? "later" : now < Date.parse(c.end) ? "now" : "done");

/**
 * The day, kept current: "starts in", "on now" and "finished" are worked out every 30 seconds, and
 * the data (new attendance marks) is fetched again whenever the app comes back to the screen and
 * every 5 minutes while it is open.
 */
export function TodayView({ data }: { data: Today }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.parse(data.now));

  useEffect(() => {
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 5 * 60_000);
    const onShow = () => {
      if (document.visibilityState === "visible") {
        setNow(Date.now());
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [router]);

  const at = new Date(now);
  const nextCheck = data.nextCheckAt && Date.parse(data.nextCheckAt) > now ? new Date(data.nextCheckAt) : null;
  const remaining = data.today.filter((c) => phaseOf(c, now) !== "done");
  const current = data.today.find((c) => phaseOf(c, now) === "now");
  const upcoming = data.today.find((c) => phaseOf(c, now) === "later");

  let summary: string;
  if (!data.hasTimetable) summary = "";
  else if (data.today.length === 0) summary = "No classes today.";
  else if (current) summary = `${current.courseTitle} is on now.`;
  else if (upcoming) summary = `Next: ${upcoming.courseTitle} at ${clockLabel(new Date(upcoming.start))}.`;
  else summary = "Classes are over for today.";

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Today</h1>
        <p className={`hand ${styles.date}`}>{dateLabel(at)}</p>
        <p className={styles.status}>
          {data.checkedAt ? (
            <>
              Attendance checked <strong>{ago(new Date(data.checkedAt), at)}</strong>.
            </>
          ) : (
            "Your attendance hasn't been checked yet."
          )}
          {nextCheck && <> Next check at {clockLabel(nextCheck)}.</>}
        </p>
      </div>

      {!data.hasTimetable ? (
        <div className={styles.empty}>
          <div className={styles.emptyGuard} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={styles.emptyTitle}>Your timetable is on its way.</p>
          <p className={styles.emptyText}>
            The watchman reads your class times from the CMS on your next check{nextCheck ? `, at ${clockLabel(nextCheck)}` : ""}. Your day shows up here after it.
          </p>
        </div>
      ) : (
        <>
          <p className={`hand ${styles.summary}`}>{summary}</p>

          {data.today.length > 0 && (
            <ol className={styles.day} aria-label="Today's classes">
              {data.today.map((c, i) => (
                <ClassRow key={c.start} c={c} phase={phaseOf(c, now)} now={now} nextCheck={nextCheck} index={i} />
              ))}
            </ol>
          )}

          {data.next && remaining.length === 0 && (
            <section className={styles.next} aria-labelledby="next-day">
              <h2 id="next-day" className={`hand ${styles.nextTitle}`}>
                {data.next.daysAhead === 1 ? "Tomorrow" : weekday(new Date(data.next.date))}
              </h2>
              <ol className={styles.nextList}>
                {data.next.classes.map((c) => (
                  <li key={c.start} className={styles.nextItem}>
                    <span className={styles.nextTime}>{clockLabel(new Date(c.start))}</span>
                    <span className={styles.nextCourse}>{c.courseTitle}</span>
                    {c.room && <span className={styles.nextRoom}>{c.room}</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </>
  );
}

function ClassRow({ c, phase, now, nextCheck, index }: { c: TodayClass; phase: Phase; now: number; nextCheck: Date | null; index: number }) {
  const start = new Date(c.start);
  const end = new Date(c.end);
  const progress = phase === "now" ? Math.min(1, (now - start.getTime()) / (end.getTime() - start.getTime())) : 0;
  const marked = c.mark && c.mark.state !== "unmarked";

  return (
    <li className={`${styles.cls} ${styles[phase]}`} style={{ ["--i" as string]: Math.min(index, 8), ["--progress" as string]: progress.toFixed(3) }}>
      <div className={styles.time}>
        <span className={styles.start}>{clockLabel(start)}</span>
        <span className={styles.end}>to {clockLabel(end)}</span>
      </div>
      <span className={styles.node} aria-hidden="true" />
      <div className={styles.body}>
        <p className={styles.course}>{c.courseTitle}</p>
        {c.room && <p className={styles.room}>Room {c.room}</p>}

        {phase === "later" && <p className={styles.phase}>Starts {until(start.getTime() - now)}</p>}
        {phase === "now" && (
          <div className={styles.onNow}>
            <p className={styles.phase}>On now, until {clockLabel(end)}</p>
            <span className={styles.progress} role="img" aria-label={`${Math.round(progress * 100)}% of the class done`}>
              <span />
            </span>
          </div>
        )}

        {(phase === "done" || marked) && c.mark && <MarkStamp mark={c.mark} nextCheck={nextCheck} />}

        {c.allowance && c.allowance.state !== "unknown" && (
          <Link href="/attendance" className={`${styles.allow} ${styles[`allow_${c.allowance.state}`]}`}>
            {c.allowance.state === "over"
              ? `${formatHours(c.allowance.overByHours ?? 0)} over the limit`
              : `${formatHours(c.allowance.leftHours ?? 0)} left to miss`}
          </Link>
        )}
      </div>
    </li>
  );
}

function MarkStamp({ mark, nextCheck }: { mark: NonNullable<TodayClass["mark"]>; nextCheck: Date | null }) {
  switch (mark.state) {
    case "present":
      return <p className={`hand ${styles.stamp} ${styles.present}`}>Present ✓</p>;
    case "absent":
      return <p className={`hand ${styles.stamp} ${styles.absent}`}>Marked absent ✗</p>;
    case "mixed":
      return (
        <p className={`hand ${styles.stamp} ${styles.mixed}`}>
          {formatHours(mark.presentHours)} present, {formatHours(mark.absentHours)} absent
        </p>
      );
    default:
      return (
        <p className={styles.unmarked}>
          <span className={`hand ${styles.stamp} ${styles.pending}`}>Not marked yet</span>
          <span className={styles.pendingHint}>{nextCheck ? `Checked again at ${clockLabel(nextCheck)}` : "Checked again on the next round"}</span>
        </p>
      );
  }
}
