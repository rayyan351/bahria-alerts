"use client";

import { describeEvent } from "@bahria-alerts/core";
import { useState } from "react";
import { Glyph } from "../../components/Glyph";
import ui from "../../components/ui.module.css";
import { api, ApiError } from "../../lib/api";
import { clockLabel, dayLabel, pktDay } from "../../lib/time";
import type { Alert } from "../../server/alerts";
import styles from "./alerts.module.css";

/**
 * The alerts, newest first, grouped by Karachi day, written on the copy's ruled lines.
 * Worded by the same code as the notifications. `now` is fixed at page load so the server and
 * browser render the same words.
 */
export function AlertList({ initial, next, now }: { initial: Alert[]; next: string | null; now: number }) {
  const [alerts, setAlerts] = useState(initial);
  const [cursor, setCursor] = useState(next);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const at = new Date(now);

  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const page = await api<{ alerts: Alert[]; next: string | null }>(`/api/alerts?cursor=${encodeURIComponent(cursor)}`);
      setAlerts((a) => [...a, ...page.alerts]);
      setCursor(page.next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load more. Try again.");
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
    <div className={styles.list}>
      {days.map((day) => (
        <section key={day.key} className={styles.day} aria-label={day.label}>
          <h2 className={`hand ${styles.dayLabel}`}>{day.label}</h2>
          <ol className={styles.items}>
            {day.items.map((a, i) => {
              const line = describeEvent({ kind: a.kind, payload: { ...a.payload, courseTitle: a.payload.courseTitle ?? a.course } }, { now: at, attendanceWarnBelow: 75 });
              return (
                <li key={a.id} className={`${styles.item} ${styles[line.tone]}`} style={{ ["--i" as string]: Math.min(i, 8) }}>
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
