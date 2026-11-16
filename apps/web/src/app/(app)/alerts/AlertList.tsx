"use client";

import { describeEvent } from "@bahria-alerts/core";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../../components/Glyph";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { clockLabel, dayLabel, pktDay } from "../../../lib/time";
import type { Alert, AlertAction } from "../../../server/alerts";
import styles from "./alerts.module.css";
import { LmsTip } from "./LmsTip";

/**
 * The alerts, newest first, grouped by Karachi day, written on the copy's ruled lines.
 * Worded by the same code as the notifications. `now` is fixed at page load so the server and
 * browser render the same words. `focus` is the alert a notification was tapped for.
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
    // Wait a moment: the one-time tip and the fonts can still move things just after the first paint.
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
  // The tip about the LMS buttons sits under the first one, where the question comes up.
  const firstLms = alerts.find((a) => a.action?.external && a.action.href.startsWith("https://lms."))?.id ?? null;

  return (
    <div className={styles.list}>
      {days.map((day) => (
        <section key={day.key} className={styles.day} aria-label={day.label}>
          <h2 className={`hand ${styles.dayLabel}`}>{day.label}</h2>
          <ol className={styles.items}>
            {day.items.map((a, i) => {
              const line = describeEvent({ kind: a.kind, payload: { ...a.payload, courseTitle: a.payload.courseTitle ?? a.course } }, { now: at, attendanceWarnBelow: 75 });
              const isFocus = a.id === focus;
              return (
                <li
                  key={a.id}
                  id={`alert-${a.id}`}
                  ref={isFocus ? focused : undefined}
                  className={`${styles.item} ${styles[line.tone]} ${isFocus ? styles.focus : ""}`}
                  style={{ ["--i" as string]: Math.min(i, 8) }}
                >
                  {line.tone === "urgent" && (
                    <span className={`hand ${styles.mark}`} aria-hidden="true">
                      !
                    </span>
                  )}
                  <span className={styles.glyph}>
                    <Glyph name={line.glyph} size={20} />
                  </span>
                  <div className={styles.body}>
                    <p className={styles.meta}>
                      <span className={styles.label}>{line.label}</span>
                      <time className={styles.time} dateTime={a.createdAt}>
                        {clockLabel(new Date(a.createdAt))}
                      </time>
                    </p>
                    {line.course && <p className={styles.course}>{line.course}</p>}
                    <p className={styles.headline}>{line.headline}</p>
                    {line.detail && <p className={styles.detail}>{line.detail}</p>}
                    {(a.action || a.submitted) && (
                      <div className={styles.actions}>
                        {a.submitted && <span className={`hand ${styles.stamp}`}>Submitted ✓</span>}
                        {a.action && <ActionButton action={a.action} />}
                      </div>
                    )}
                    {a.id === firstLms && <LmsTip />}
                  </div>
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
      {cursor && (
        <div className={styles.more}>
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
      )}
      {!cursor && alerts.length > 0 && <p className={`hand ${styles.end}`}>That&apos;s everything from the last 30 days.</p>}
    </div>
  );
}

/** One clear thing to do. The LMS and CMS open in a new tab, so the alerts stay where they were. */
function ActionButton({ action }: { action: AlertAction }) {
  const cls = `${ui.btn} ${ui.small} ${action.primary ? ui.primary : ""} ${styles.action}`;
  if (!action.external) {
    return (
      <Link href={action.href} className={cls}>
        {action.label}
      </Link>
    );
  }
  const site = action.href.startsWith("https://lms.") ? "the LMS" : "the CMS";
  return (
    <a href={action.href} className={cls} target="_blank" rel="noopener noreferrer">
      {action.label}
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M14 4h6v6" />
        <path d="M20 4 11 13" />
        <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
      </svg>
      <span className="visually-hidden">(opens {site})</span>
    </a>
  );
}
