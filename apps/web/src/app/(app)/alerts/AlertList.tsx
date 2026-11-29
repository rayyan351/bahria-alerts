"use client";

import { describeEvent, type AlertTone } from "@bahria-alerts/core";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../../components/Glyph";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { clockLabel, dayLabel, pktDay } from "../../../lib/time";
import { markSeen, seenAt, SEEN_EVENT } from "../../../lib/seen";
import type { Alert, AlertAction } from "../../../server/alerts";
import styles from "./alerts.module.css";

const WELL: Record<AlertTone, string | undefined> = { urgent: ui.wellBad, bad: ui.wellBad, good: ui.wellGood, news: undefined };

type Filter = "all" | "assignments" | "attendance";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "assignments", label: "Assignments" },
  { key: "attendance", label: "Attendance" },
];

const isAssignment = (a: Alert) => a.payload.itemType === "assignment" || a.kind === "reminder_24h" || a.kind === "reminder_3h";
const matches = (a: Alert, f: Filter) => f === "all" || (f === "attendance" ? a.kind === "attendance_marked" : isAssignment(a));

/** Today, Yesterday, This week, then the date. */
function groupLabel(d: Date, now: Date): string {
  const diff = pktDay(now) - pktDay(d);
  if (diff <= 1) return dayLabel(d, now);
  if (diff < 7) return "This week";
  return dayLabel(d, now);
}

/**
 * The alerts, newest first, in groups. "Read" is kept in this browser only (lib/seen). Worded by
 * the same code as the notifications; `now` is fixed at page load so server and browser agree.
 */
export function AlertList({ initial, next, now, focus, checked }: { initial: Alert[]; next: string | null; now: number; focus: string | null; checked: string }) {
  const [alerts, setAlerts] = useState(initial);
  const [cursor, setCursor] = useState(next);
  const [filter, setFilter] = useState<Filter>("all");
  const [seen, setSeen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef<HTMLLIElement>(null);
  const at = new Date(now);

  useEffect(() => {
    const read = () => setSeen(seenAt());
    read();
    window.addEventListener(SEEN_EVENT, read);
    return () => window.removeEventListener(SEEN_EVENT, read);
  }, []);

  // Opened from a notification: bring that alert into view, then tidy the address.
  useEffect(() => {
    if (!focus) return;
    window.history.replaceState(window.history.state, "", "/alerts");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

  const isUnread = (a: Alert) => seen !== null && Date.parse(a.createdAt) > seen;
  const unread = alerts.filter(isUnread).length;
  const shown = alerts.filter((a) => matches(a, filter));
  const groups: { label: string; items: Alert[] }[] = [];
  for (const a of shown) {
    const label = groupLabel(new Date(a.createdAt), at);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(a);
    else groups.push({ label, items: [a] });
  }

  return (
    <>
      <header className={`${styles.head} rise`}>
        <div>
          <p className={styles.unread}>{seen === null ? " " : unread === 0 ? "All caught up" : `${unread} unread`}</p>
          <h1 className={ui.pageTitle}>Alerts</h1>
        </div>
        <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => markSeen()} disabled={unread === 0}>
          Mark read
        </button>
      </header>

      <div className={`${ui.segments} ${styles.segments} rise`} style={{ ["--i" as string]: 1 }} role="tablist" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} className={ui.segment} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>

      {groups.length === 0 && <p className={`${ui.card} ${styles.none}`}>Nothing here in the last 30 days.</p>}

      {groups.map((g, gi) => (
        <section key={`${g.label}-${gi}`} className={`${ui.section} ${styles.group} rise`} style={{ ["--i" as string]: Math.min(gi + 2, 6) }} aria-label={g.label}>
          <h2 className={ui.sectionTitle}>{g.label}</h2>
          <ol className={`${ui.card} ${ui.list} ${ui.indent}`}>
            {g.items.map((a) => (
              <Row key={a.id} a={a} at={at} unread={isUnread(a)} isFocus={a.id === focus} focusRef={a.id === focus ? focused : undefined} />
            ))}
          </ol>
        </section>
      ))}

      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      {cursor && (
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
      )}
      <p className={ui.footnote}>{checked}</p>
    </>
  );
}

function Row({ a, at, unread, isFocus, focusRef }: { a: Alert; at: Date; unread: boolean; isFocus: boolean; focusRef: React.Ref<HTMLLIElement> | undefined }) {
  const line = describeEvent({ kind: a.kind, payload: { ...a.payload, courseTitle: a.payload.courseTitle ?? a.course } }, { now: at, attendanceWarnBelow: 75 });
  const detail = [line.headline, line.detail].filter(Boolean).join(". ");
  const action = a.action;
  const body = (
    <>
      {unread && <span className={styles.unreadDot} aria-label="Unread" />}
      <span className={`${ui.well} ${WELL[line.tone] ?? ""}`}>
        <Glyph name={line.glyph} size={18} />
      </span>
      <span className={ui.rowMain}>
        <span className={styles.top}>
          <span className={`${ui.rowTitle} ${line.tone === "urgent" ? styles.urgent : ""}`}>{line.label}</span>
          <time className={styles.time} dateTime={a.createdAt}>
            {clockLabel(new Date(a.createdAt))}
          </time>
        </span>
        {line.course && <span className={`${styles.course} ${ui.clip}`}>{line.course}</span>}
        <span className={`${ui.rowSub} ${ui.clamp2}`}>{detail}</span>
        {(a.submitted || action?.primary) && (
          <span className={styles.extras}>
            {a.submitted && <span className={`${ui.pill} ${ui.pillGood}`}>Submitted ✓</span>}
            {action?.primary && <ActionButton action={action} />}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li id={`alert-${a.id}`} ref={focusRef} className={isFocus ? styles.focus : undefined}>
      {action && !action.primary && !action.external ? (
        <Link href={action.href} className={`${ui.row} ${styles.row}`}>
          {body}
        </Link>
      ) : (
        <div className={`${ui.row} ${styles.row}`}>{body}</div>
      )}
    </li>
  );
}

function ActionButton({ action }: { action: AlertAction }) {
  const cls = `${ui.btn} ${ui.small} ${ui.primary}`;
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
      <span className="visually-hidden">(opens the CMS)</span>
    </a>
  );
}
