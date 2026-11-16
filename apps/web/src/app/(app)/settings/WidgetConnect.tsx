"use client";

import { useEffect, useState } from "react";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import type { AccountStatus } from "../../../server/account";
import styles from "./settings.module.css";

/** Where the Android app is downloaded from (served by the web app; see apps/android/README.md). */
export const APK_URL = "/downloads/bahria-alerts.apk";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/**
 * Two steps, both a single tap: get the app, then connect it. Connecting makes a read-only key and
 * shows a button that opens the app with it (an Android intent link: the key never leaves the phone).
 * Without the app installed, that link falls back to this page with a nudge to install first.
 */
export function WidgetConnect({ widgets, needsApp }: { widgets: AccountStatus["widgets"]; needsApp: boolean }) {
  const [list, setList] = useState(widgets);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [android, setAndroid] = useState(true);

  useEffect(() => setAndroid(/android/i.test(navigator.userAgent)), []);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ id: string; connectUrl: string }>("/api/widget-keys", { method: "POST", body: {} });
      setLink(res.connectUrl);
      // Five at most: the server drops the oldest, and so does this list.
      setList((l) => [...l, { id: res.id, addedAt: new Date().toISOString(), lastUsedAt: null }].slice(-5));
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

  return (
    <>
      <p className={styles.intro}>
        Today&apos;s classes, whether each was marked, and hours left to miss, right on your Android home screen. It refreshes about every 30 minutes, and
        when you tap it.
      </p>
      {!android && <p className={styles.quiet}>Open this page on your Android phone to set it up.</p>}

      <ol className={styles.steps}>
        <li className={needsApp ? styles.stepFocus : undefined}>
          <p className={styles.stepTitle}>Get the app</p>
          {needsApp && <p className={styles.stepNote}>Install the app first, then come back and tap Connect again.</p>}
          <p className={styles.stepText}>Your phone may ask you to allow installing apps from your browser. That&apos;s expected: the app isn&apos;t on the Play Store.</p>
          <a href={APK_URL} className={`${ui.btn} ${ui.small}`} download>
            Download the app
          </a>
        </li>
        <li>
          <p className={styles.stepTitle}>Connect it to your account</p>
          {link ? (
            <>
              <p className={styles.stepText}>One more tap: this opens the app and connects it.</p>
              <a href={link} className={`${ui.btn} ${ui.primary} ${ui.small}`}>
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
          <p className={styles.stepText}>Press and hold an empty spot on your home screen, tap Widgets, find Bahria Alerts, and drag it into place.</p>
        </li>
      </ol>

      {list.length > 0 && (
        <ul className={styles.devices}>
          {list.map((w) => (
            <li key={w.id}>
              <div>
                <p className={styles.deviceName}>Widget connected {shortDate(w.addedAt)}</p>
                <p className={styles.deviceMeta}>{w.lastUsedAt ? `Last updated ${shortDate(w.lastUsedAt)}` : "Not used yet"}</p>
              </div>
              <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => remove(w.id)}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
