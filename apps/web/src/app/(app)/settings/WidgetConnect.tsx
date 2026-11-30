"use client";

import { useCallback, useEffect, useState } from "react";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { formatPkt } from "../../../lib/rounds";
import type { AccountStatus } from "../../../server/account";
import styles from "./settings.module.css";

/** Where the Android app is downloaded from (served by the web app; see apps/android/README.md). ?v= is the versionName: raise it with each release so no phone gets a cached old APK. */
export const APK_URL = "/downloads/bahria-alerts.apk?v=1.5";

type Widget = AccountStatus["widgets"][number];

const PKT = 5 * 3_600_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pktDayNumber = (ms: number) => Math.floor((ms + PKT) / 86_400_000);

/** "today at 2:56 am", "yesterday at 9:10 pm", "14 Nov at 8:00 am", always in Karachi time. */
function updatedAt(iso: string): string {
  const d = new Date(iso);
  const days = pktDayNumber(Date.now()) - pktDayNumber(d.getTime());
  const local = new Date(d.getTime() + PKT);
  const day = days <= 0 ? "today" : days === 1 ? "yesterday" : `${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]}`;
  return `${day} at ${formatPkt(d)}`;
}

/** After "Open the app to finish", look for the app's first fetch this long (it normally lands in seconds). */
const WAIT_FOR_APP_MS = 3 * 60_000;
const POLL_MS = 3_000;

/**
 * Connected: a ticked card saying when the widget last updated, with Disconnect. Not connected (or
 * adding another phone): three steps, get the app, connect, add it to the home screen. Connecting
 * makes a read-only key and shows a link that opens the app with it (an Android intent link: the
 * key never leaves the phone). Once the app has used the key, this page notices and shows Connected.
 */
export function WidgetConnect({ widgets, needsApp }: { widgets: Widget[]; needsApp: boolean }) {
  const [list, setList] = useState(widgets);
  const [pending, setPending] = useState<{ id: string; link: string; since: number } | null>(null);
  const [adding, setAdding] = useState(needsApp);
  const [justConnected, setJustConnected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [android, setAndroid] = useState(true);

  useEffect(() => setAndroid(/android/i.test(navigator.userAgent)), []);

  const reload = useCallback(async () => {
    try {
      const me = await api<{ widgets: Widget[] }>("/api/me");
      setList(me.widgets);
      return me.widgets;
    } catch {
      return null; // offline or signed out: keep what we show
    }
  }, []);

  // Coming back to this page (from the app, or another tab): show what is connected now.
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [reload]);

  // While a connect link is waiting to be opened, watch for the app's first fetch: on coming back
  // from the app, and every few seconds while this page is on screen.
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      if (Date.now() - pending.since > WAIT_FOR_APP_MS) return;
      const now = await reload();
      if (!stopped && now?.some((w) => w.id === pending.id)) {
        setJustConnected(pending.id);
        setPending(null);
        setAdding(false);
      }
    };
    const timer = window.setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [pending, reload]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ id: string; connectUrl: string }>("/api/widget-keys", { method: "POST", body: {} });
      setPending({ id: res.id, link: res.connectUrl, since: Date.now() });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't connect. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api(`/api/widget-keys/${id}`, { method: "DELETE" });
      setList((l) => l.filter((w) => w.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't disconnect. Try again.");
    }
  }

  const connected = list.length > 0;
  const showSteps = !connected || adding || pending !== null;

  return (
    <>
      <p className={styles.intro}>
        Today&apos;s classes, whether each was marked, and hours left to miss, right on your Android home screen. It refreshes about every 30 minutes, and
        when you tap its arrow.
      </p>

      {connected && (
        <ul className={styles.widgets}>
          {list.map((w, i) => (
            <li key={w.id} className={w.id === justConnected ? styles.widgetNew : undefined}>
              <span className={styles.widgetTick} aria-hidden="true">
                ✓
              </span>
              <div className={styles.widgetText}>
                <p className={styles.deviceName}>{list.length > 1 ? `Widget connected on phone ${i + 1}` : "Widget connected"}</p>
                <p className={styles.deviceMeta} suppressHydrationWarning>
                  Last updated {updatedAt(w.lastUsedAt)}
                </p>
              </div>
              <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => remove(w.id)}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      {justConnected && !pending && (
        <p className={styles.after} role="status">
          All set. If the widget isn&apos;t on your home screen yet, tap &quot;Add the widget to my home screen&quot; in the app.
        </p>
      )}

      {connected && !showSteps && (
        <button type="button" className={`${ui.link} ${styles.another}`} onClick={() => setAdding(true)}>
          Set it up on another phone
        </button>
      )}

      {showSteps && (
        <>
          {!android && <p className={styles.quiet}>Open this page on your Android phone to set it up.</p>}
          <ol className={styles.steps}>
            <li className={needsApp ? styles.stepFocus : undefined}>
              <p className={styles.stepTitle}>Get the app</p>
              {needsApp && <p className={styles.stepNote}>The app isn&apos;t installed yet. Install it, then tap Connect again.</p>}
              <p className={styles.stepText}>
                Your phone may ask you to allow installing apps from your browser. That&apos;s expected: the app isn&apos;t on the Play Store. Already
                installed? Skip this.
              </p>
              <a href={APK_URL} className={`${ui.btn} ${ui.small}`} download>
                Download the app
              </a>
            </li>
            <li>
              <p className={styles.stepTitle}>Connect it to your account</p>
              {pending ? (
                <>
                  <p className={styles.stepText}>One more tap: this opens the app and connects it. Then come back here.</p>
                  <a href={pending.link} className={`${ui.btn} ${ui.primary} ${ui.small}`}>
                    Open the app to finish
                  </a>
                </>
              ) : (
                <>
                  <p className={styles.stepText}>Links the app to your account. There&apos;s nothing to type.</p>
                  <button type="button" className={`${ui.btn} ${ui.primary} ${ui.small}`} onClick={connect} disabled={busy}>
                    {busy ? "Connecting" : "Connect the widget"}
                  </button>
                </>
              )}
            </li>
            <li>
              <p className={styles.stepTitle}>Add it to your home screen</p>
              <p className={styles.stepText}>
                The app offers to do it for you. Or press and hold an empty spot on your home screen, tap Widgets, find Bahria Alerts, and drag it into
                place.
              </p>
            </li>
          </ol>
          {connected && !pending && (
            <button type="button" className={`${ui.link} ${styles.another}`} onClick={() => setAdding(false)}>
              Cancel
            </button>
          )}
        </>
      )}

      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
