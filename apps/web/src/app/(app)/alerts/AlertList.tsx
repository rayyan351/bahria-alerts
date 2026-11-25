"use client";

import { describeEvent, type AlertTone } from "@bahria-alerts/core";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../../components/Glyph";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { clockLabel, dayLabel, pktDay } from "../../../lib/time";
import type { Alert, AlertAction } from "../../../server/alerts";
import styles from "./alerts.module.css";

const WELL: Record<AlertTone, string | undefined> = { urgent: ui.wellBad, bad: ui.wellBad, good: ui.wellGood, news: undefined };

/**
 * The alerts, newest first, grouped by Karachi day. Each shows two lines; a tap opens the details
 * and the next step. Worded by the same code as the notifications. `now` is fixed at page load so
 * the server and browser render the same words. `focus` is the alert a notification was tapped for.
 */
export function AlertList({ initial, next, now, focus }: { initial: Alert[]; next: string | null; now: number; focus: string | null }) {
  const [alerts, setAlerts] = useState(initial);
  const [cursor, setCursor] = useState(next);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef<HTMLLIElement>(null);
  const at = new Date(now);

  // Opened from a notification: bring that alert into view, then tidy the address so a refresh doesn't repeat it.
  useEffect(() => {
    if (!focus) return;
    window.history.replaceState(window.history.state, "", "/alerts");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Wait a moment: fonts can still move things just after the first paint.
    const t = window.setTimeout(() => focused.current?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" }), 180);
    return () => window.clearTimeout(t);
  }, [focus]);

  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const page = await api<{ alerts: Alert[]; next: string | null }>(`/api/alerts?cursor=${encodeURIComponent(cursor)}`);
      setAlerts((a) => [...a, ...page.alerts]);
      setCursor(page.next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load more. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  const days: { key: number; label: string; items: Alert[] }[] = [];
  for (const a of alerts) {
    const d = new Date(a.createdAt);
    const key = pktDay(d);
    const last = days[days.length - 1];
    if (last?.key === key) last.items.push(a);
    else days.push({ key, label: dayLabel(d, at), items: [a] });
  }

  return (
    <>
      {days.map((day) => (
        <section key={day.key} className={ui.section} aria-label={day.label}>
          <h2 className={ui.sectionTitle}>{day.label}</h2>
          <ol className={`${ui.card} ${ui.list}`}>
            {day.items.map((a) => {
              const line = describeEvent({ kind: a.kind, payload: { ...a.payload, courseTitle: a.payload.courseTitle ?? a.course } }, { now: at, attendanceWarnBelow: 75 });
              const isFocus = a.id === focus;
              const hasMore = Boolean(line.detail || a.action);
              const summary = (
                <>
                  <span className={`${ui.well} ${WELL[line.tone] ?? ""}`}>
                    <Glyph name={line.glyph} size={20} />
                  </span>
                  <span className={ui.rowMain}>
                    <span className={styles.top}>
                      <span className={`${ui.rowTitle} ${line.tone === "urgent" ? styles.urgent : ""}`}>{line.label}</span>
                      {a.submitted && <span className={`${ui.pill} ${ui.pillGood} ${styles.done}`}>Submitted ✓</span>}
                      <time className={styles.time} dateTime={a.createdAt}>
                        {clockLabel(new Date(a.createdAt))}
                      </time>
                    </span>
                    <span className={`${ui.rowSub} ${styles.sub}`}>
                      {line.course ? `${line.course}: ` : ""}
                      <span className={styles.headline}>{line.headline}</span>
                    </span>
                  </span>
                </>
              );
              return (
                <li key={a.id} id={`alert-${a.id}`} ref={isFocus ? focused : undefined} className={isFocus ? styles.focus : undefined}>
                  {hasMore ? (
                    <details className={styles.alert} open={isFocus || undefined}>
                      <summary className={`${ui.row} ${styles.summary}`}>{summary}</summary>
                      <div className={styles.more}>
                        {line.detail && <p>{line.detail}</p>}
                        {a.action && <ActionButton action={a.action} />}
                      </div>
                    </details>
                  ) : (
                    <div className={`${ui.row} ${styles.summary}`}>{summary}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      {cursor ? (
        <div className={styles.older}>
          <button type="button" className={ui.btn} onClick={more} disabled={busy}>
            {busy ? (
              <>
                <span className={ui.spinner} aria-hidden="true" /> Loading
              </>
            ) : (
              "Show older alerts"
            )}
          </button>
        </div>
      ) : (
        alerts.length > 0 && <p className={`${ui.footnote} ${styles.end}`}>That&apos;s everything from the last 30 days.</p>
      )}
    </>
  );
}

/** One clear thing to do. The CMS opens in a new tab, so the alerts stay where they were. */
function ActionButton({ action }: { action: AlertAction }) {
  const cls = `${ui.btn} ${ui.small} ${action.primary ? ui.primary : ""}`;
  if (!action.external) {
    return (
      <Link href={action.href} className={cls}>
        {action.label}
      </Link>
    );
  }
  return (
    <a href={action.href} className={cls} target="_blank" rel="noopener noreferrer">
      {action.label}
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M14 4h6v6" />
        <path d="M20 4 11 13" />
        <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
      </svg>
      <span className="visually-hidden">(opens the CMS)</span>
    </a>
  );
}
