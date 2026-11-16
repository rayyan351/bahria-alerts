"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Chowkidar } from "../../../components/Chowkidar";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { currentSubscription, deviceLabel, isIos, pushState, showWelcome, subscribe, type PushState } from "../../../lib/push-client";
import styles from "./setup.module.css";

type State = PushState | "checking" | "working" | "no-keys";

export function PushSetup({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const [state, setState] = useState<State>("checking");
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("this device");
  const [ios, setIos] = useState(false);

  useEffect(() => {
    setLabel(deviceLabel());
    setIos(isIos());
    if (!vapidPublicKey) {
      setState("no-keys");
      return;
    }
    pushState().then(setState, () => setState("unsupported"));
  }, [vapidPublicKey]);

  async function turnOn() {
    if (!vapidPublicKey) return;
    setError(null);
    setState("working");
    try {
      const sub = await subscribe(vapidPublicKey);
      await api("/api/push", { method: "POST", body: { endpoint: sub.endpoint, keys: sub.keys, deviceLabel: deviceLabel() } });
      setState("on");
      await showWelcome().catch(() => undefined);
    } catch (err) {
      if (err instanceof Error && err.message === "denied") {
        setState(Notification.permission === "denied" ? "denied" : "off");
        if (Notification.permission !== "denied") setError("Alerts need your permission. Tap the button again and choose Allow.");
        return;
      }
      setState("off");
      setError(err instanceof ApiError ? err.message : "This browser couldn't turn alerts on. Please try again.");
    }
  }

  async function turnOff() {
    setError(null);
    const sub = await currentSubscription();
    if (sub) {
      await api("/api/push", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => undefined);
      await sub.unsubscribe().catch(() => undefined);
    }
    setState("off");
  }

  const says: Record<State, string> = {
    checking: "One sec…",
    working: "Asking your phone…",
    off: "One tap and I'll knock when something changes.",
    on: "Done. I'll whistle when something changes.",
    denied: "Notifications are blocked for this site.",
    unsupported: "This browser can't take my whistle.",
    "ios-needs-home-screen": "iPhones need one extra step. I'll wait.",
    "no-keys": "Alerts aren't switched on yet.",
  };

  return (
    <div className={styles.layout}>
      <div className={styles.copy}>
        <h1 className={styles.title}>Turn on alerts {ios ? "on this iPhone" : "on this device"}</h1>

        {(state === "off" || state === "working") && (
          <>
            <p className={styles.lede}>
              New assignments, deadline changes, reminders, attendance and results arrive as notifications on {label}, even when the browser is closed.
            </p>
            {error && (
              <p className={ui.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={turnOn} disabled={state === "working"}>
                {state === "working" ? (
                  <>
                    <span className={ui.spinner} aria-hidden="true" /> Turning on
                  </>
                ) : (
                  "Turn on alerts"
                )}
              </button>
              <Link href="/alerts" className={ui.link}>
                Skip for now
              </Link>
            </div>
            <p className={styles.fine}>Your phone will ask for permission. Choose Allow.</p>
          </>
        )}

        {state === "on" && (
          <>
            <div className={styles.stamp} aria-hidden="true">
              <span className="hand">Alerts on</span>
            </div>
            <p className={styles.lede}>
              Alerts are on for {label}. We just sent a test notification so you can see one. Want them on another phone or laptop too? Sign in there and turn
              them on.
            </p>
            <div className={styles.actions}>
              <Link href="/alerts" className={`${ui.btn} ${ui.primary}`}>
                See your alerts
              </Link>
              <button type="button" className={ui.link} onClick={turnOff}>
                Turn off on this device
              </button>
            </div>
          </>
        )}

        {state === "ios-needs-home-screen" && (
          <>
            <p className={styles.lede}>Apple only lets websites send notifications once they&apos;re on your Home Screen (iOS 16.4 or newer). It takes ten seconds:</p>
            <ol className={styles.steps}>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">1</span>
                <span>
                  Tap <ShareIcon /> <strong>Share</strong> in Safari&apos;s toolbar.
                </span>
              </li>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">2</span>
                <span>
                  Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
                </span>
              </li>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">3</span>
                <span>
                  Open <strong>Bahria Alerts</strong> from your Home Screen. You&apos;ll land back here with a button to turn alerts on.
                </span>
              </li>
            </ol>
            <p className={styles.fine}>
              Not using Safari? Open this page in Safari first. Meanwhile, everything shows up on your{" "}
              <Link href="/alerts" className={ui.link}>
                alerts page
              </Link>
              .
            </p>
          </>
        )}

        {state === "denied" && (
          <>
            <p className={styles.lede}>Notifications for this site were blocked, so the browser won&apos;t ask again. To unblock them:</p>
            <ol className={styles.steps}>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">1</span>
                <span>Tap the icon to the left of the address bar (a lock or sliders).</span>
              </li>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">2</span>
                <span>
                  Open <strong>Notifications</strong> (or Site settings) and choose <strong>Allow</strong>.
                </span>
              </li>
              <li>
                <span className={`hand ${styles.num}`} aria-hidden="true">3</span>
                <span>Reload this page and tap Turn on alerts.</span>
              </li>
            </ol>
            <div className={styles.actions}>
              <button type="button" className={ui.btn} onClick={() => window.location.reload()}>
                Reload
              </button>
            </div>
          </>
        )}

        {state === "unsupported" && (
          <p className={styles.lede}>
            This browser can&apos;t show notifications. Chrome, Edge, Firefox and Samsung Internet can, and so can Safari on a Mac or from an iPhone&apos;s Home
            Screen. Everything still shows up on your{" "}
            <Link href="/alerts" className={ui.link}>
              alerts page
            </Link>
            .
          </p>
        )}

        {state === "no-keys" && (
          <p className={styles.lede}>
            Notifications aren&apos;t set up on this server yet. Your alerts still show up on your{" "}
            <Link href="/alerts" className={ui.link}>
              alerts page
            </Link>
            .
          </p>
        )}
      </div>

      <div className={styles.side} aria-hidden="true">
        <p key={state} className={`hand ${styles.says}`}>
          {says[state]}
        </p>
        <div className={styles.guard}>
          <Chowkidar whistling={state === "on"} />
        </div>
      </div>
    </div>
  );
}

function ShareIcon() {
  return (
    <svg className={styles.share} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 15V3.5M8 7l4-4 4 4" />
      <path d="M8.5 10.5H6.5a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-8.5a1 1 0 0 0-1-1h-2" />
    </svg>
  );
}
