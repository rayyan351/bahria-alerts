import { isScheduled, paperIsOver, paperStartsAt, paperTime, type ExamPaper } from "@bahria-alerts/core";
import { pktDay } from "../../../lib/time";
import styles from "./exams.module.css";

/* The student's papers by date: the next one stands out, finished ones step back. */

export function Papers({ papers, now }: { papers: ExamPaper[]; now: Date }) {
  const mine = papers.filter(isScheduled);
  const unscheduled = papers.filter((p) => !isScheduled(p));
  const next = mine.find((p) => p.date && !paperIsOver(p, now));
  // The class only matters when some papers are sat with a different one.
  const mixedClasses = new Set(mine.map((p) => p.className)).size > 1;

  return (
    <>
      <ol className={styles.papers}>
        {mine.map((p, i) => (
          <Paper key={`${p.title}-${i}`} p={p} now={now} isNext={p === next} showClass={mixedClasses} />
        ))}
      </ol>
      {unscheduled.length > 0 ? <p className={styles.unscheduled}>No date or room listed: {unscheduled.map((p) => p.title).join(", ")}.</p> : null}
    </>
  );
}

function Paper({ p, now, isNext, showClass }: { p: ExamPaper; now: Date; isNext: boolean; showClass: boolean }) {
  const over = paperIsOver(p, now);
  const at = paperStartsAt(p);
  const day = p.date ? new Date(`${p.date}T00:00:00Z`) : null;
  const part = (o: Intl.DateTimeFormatOptions) => day!.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  const when = [paperTime(p) ?? "Time not set yet", p.session?.replace(/^Session\s*-\s*/i, "Session "), showClass ? p.className : null].filter(Boolean).join(" · ");

  return (
    <li className={`${styles.paper} ${isNext ? styles.paperNext : ""} ${over ? styles.paperOver : ""}`}>
      {day ? (
        <time className={styles.paperDate} dateTime={p.start ? `${p.date}T${p.start}+05:00` : p.date!}>
          <span className={styles.paperWeekday}>{part({ weekday: "short" })}</span>
          <span className={styles.paperDay}>{day.getUTCDate()}</span>
          <span className={styles.paperMonth}>{part({ month: "short" })}</span>
        </time>
      ) : (
        <span className={styles.paperDate}>
          <span className={styles.paperMonth}>No date yet</span>
        </span>
      )}
      <div className={styles.paperMain}>
        {isNext && at ? <p className={`${styles.paperTag} no-print`}>{untilLabel(at, now)}</p> : null}
        <p className={styles.paperTitle}>{p.title}</p>
        <p className={styles.paperWhen}>
          {when}
          {over ? " · Done" : ""}
        </p>
        {p.room ? (
          <p className={styles.paperPlace}>
            <span className={styles.paperRoom}>Room {p.room}</span>
            {p.row || p.column ? <span>{[p.row ? `Row ${p.row}` : null, p.column ? `Column ${p.column}` : null].filter(Boolean).join(", ")}</span> : null}
          </p>
        ) : (
          <p className={styles.paperPlace}>Room not assigned yet</p>
        )}
      </div>
    </li>
  );
}

function untilLabel(at: Date, now: Date): string {
  const days = pktDay(at) - pktDay(now);
  if (days <= 0) return "Next, today";
  return days === 1 ? "Next, tomorrow" : `Next, in ${days} days`;
}
