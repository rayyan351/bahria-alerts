"use client";

import { formatHours } from "@bahria-alerts/core";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Chowkidar } from "../../../components/Chowkidar";
import ui from "../../../components/ui.module.css";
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
  const current = data.today.find((c) => phaseOf(c, now) === "now");
  const upcoming = data.today.find((c) => phaseOf(c, now) === "later");
  const dayOver = data.today.length > 0 && !current && !upcoming;

  return (
    <>
      <header className={ui.pageHead}>
        <h1 className={ui.pageTitle}>Today</h1>
        <p className={ui.pageSub} suppressHydrationWarning>
          {dateLabel(at)}
        </p>
      </header>

      {!data.hasTimetable ? (
        <div className={`${ui.card} ${ui.empty}`}>
          <div className={ui.emptyArt} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={ui.emptyTitle}>Your timetable is on its way</p>
          <p className={ui.emptyText}>
            Your class times are read from the CMS on your next check{nextCheck ? `, at ${clockLabel(nextCheck)}` : ""}. Your day shows up here after it.
          </p>
        </div>
      ) : (
        <>
          {current ? <NowCard c={current} now={now} /> : upcoming ? <NextCard c={upcoming} now={now} /> : null}

          {data.today.length > 0 ? (
            <section className={ui.section} aria-labelledby="classes">
              <h2 id="classes" className={ui.sectionTitle}>
                {dayOver ? "Today's classes are over" : "Classes"}
              </h2>
              <ol className={`${ui.card} ${ui.list}`}>
                {data.today.map((c) => (
                  <ClassRow key={c.start} c={c} phase={phaseOf(c, now)} now={now} />
                ))}
              </ol>
            </section>
          ) : (
            <div className={`${ui.card} ${styles.free}`}>
              <span className={`${ui.well} ${ui.wellGood}`} aria-hidden="true">
                <SunIcon />
              </span>
              <div>
                <p className={ui.rowTitle}>No classes today</p>
                <p className={ui.rowSub}>Enjoy the day off.</p>
              </div>
            </div>
          )}

          {data.next && (dayOver || data.today.length === 0) && (
            <section className={ui.section} aria-labelledby="next-day">
              <h2 id="next-day" className={ui.sectionTitle}>
                {data.next.daysAhead === 1 ? "Tomorrow" : weekday(new Date(data.next.date))}
              </h2>
              <ol className={`${ui.card} ${ui.list}`}>
                {data.next.classes.map((c) => (
                  <li key={c.start}>
                    <div className={ui.row}>
                      <Time start={new Date(c.start)} end={new Date(c.end)} />
                      <div className={ui.rowMain}>
                        <p className={`${ui.rowTitle} ${ui.clamp2}`}>{c.courseTitle}</p>
                        {c.room && <p className={ui.rowSub}>Room {c.room}</p>}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <p className={ui.footnote} suppressHydrationWarning>
            {data.checkedAt ? `Attendance checked ${ago(new Date(data.checkedAt), at)}.` : "Your attendance hasn't been checked yet."}
            {nextCheck && ` Next check at ${clockLabel(nextCheck)}.`}
          </p>
        </>
      )}
    </>
  );
}

function Time({ start, end }: { start: Date; end: Date }) {
  return (
    <div className={styles.time}>
      <span className={styles.start}>{clockLabel(start)}</span>
      <span className={styles.end}>{clockLabel(end)}</span>
    </div>
  );
}

/** The class on now: what, where, and how much is left. */
function NowCard({ c, now }: { c: TodayClass; now: number }) {
  const start = Date.parse(c.start);
  const end = Date.parse(c.end);
  const progress = Math.min(1, Math.max(0, (now - start) / (end - start)));
  return (
    <section className={styles.now} aria-label="On now">
      <p className={styles.nowLabel}>
        <span className={styles.pulse} aria-hidden="true" />
        On now
      </p>
      <p className={styles.nowCourse}>{c.courseTitle}</p>
      <p className={styles.nowMeta} suppressHydrationWarning>
        {c.room ? `Room ${c.room}. ` : ""}Ends at {clockLabel(new Date(end))}, {until(end - now).replace("in ", "")} left.
      </p>
      <span className={styles.bar} role="img" aria-label={`${Math.round(progress * 100)}% of the class done`}>
        <span style={{ transform: `scaleX(${progress.toFixed(3)})` }} />
      </span>
    </section>
  );
}

function NextCard({ c, now }: { c: TodayClass; now: number }) {
  return (
    <section className={`${styles.now} ${styles.next}`} aria-label="Next class">
      <p className={styles.nowLabel} suppressHydrationWarning>
        Next class {until(Date.parse(c.start) - now)}
      </p>
      <p className={styles.nowCourse}>{c.courseTitle}</p>
      <p className={styles.nowMeta}>
        {clockLabel(new Date(c.start))} to {clockLabel(new Date(c.end))}
        {c.room ? `, room ${c.room}` : ""}
      </p>
    </section>
  );
}

function ClassRow({ c, phase, now }: { c: TodayClass; phase: Phase; now: number }) {
  const a = c.allowance;
  // The allowance only earns a place on Today when it needs attention.
  const allowance =
    a && (a.state === "edge" || a.state === "over")
      ? a.state === "over"
        ? { text: `${formatHours(a.overByHours ?? 0)} over the absence limit`, cls: styles.over }
        : { text: `Only ${formatHours(a.leftHours ?? 0)} left to miss`, cls: styles.edge }
      : null;
  return (
    <li className={phase === "done" ? styles.done : undefined}>
      <div className={ui.row}>
        <Time start={new Date(c.start)} end={new Date(c.end)} />
        <div className={ui.rowMain}>
          <p className={`${ui.rowTitle} ${ui.clamp2}`}>{c.courseTitle}</p>
          <p className={ui.rowSub}>
            {c.room ? `Room ${c.room}` : ""}
            {allowance && (
              <>
                {c.room ? <br /> : null}
                <span className={allowance.cls}>{allowance.text}</span>
              </>
            )}
          </p>
        </div>
        <Status c={c} phase={phase} now={now} />
      </div>
    </li>
  );
}

function Status({ c, phase, now }: { c: TodayClass; phase: Phase; now: number }) {
  const m = c.mark;
  if (m?.state === "present") return <span className={`${ui.pill} ${ui.pillGood}`}>Present ✓</span>;
  if (m?.state === "absent") return <span className={`${ui.pill} ${ui.pillBad}`}>Absent ✗</span>;
  if (m?.state === "mixed") return <span className={ui.pill}>Part present</span>;
  if (phase === "now") return <span className={`${ui.pill} ${ui.pillBrand}`}>On now</span>;
  if (phase === "done") return <span className={ui.pill}>Not marked</span>;
  const soon = Date.parse(c.start) - now < 3 * 3_600_000;
  return soon ? (
    <span className={styles.soon} suppressHydrationWarning>
      {until(Date.parse(c.start) - now)}
    </span>
  ) : null;
}

function SunIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
    </svg>
  );
}
