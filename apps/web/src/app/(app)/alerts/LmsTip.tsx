"use client";

import { useEffect, useState } from "react";
import styles from "./alerts.module.css";

const KEY = "ba-lms-tip-seen";

/**
 * Explains once what the LMS buttons do when the LMS has signed the student out: it sends them to
 * the CMS, and the button works after they sign in there. Hidden for good after "Got it".
 */
export function LmsTip() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      setShow(localStorage.getItem(KEY) !== "1");
    } catch {
      setShow(true);
    }
  }, []);
  if (!show) return null;

  function dismiss() {
    setShow(false);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // Private browsing: it shows again next time, which is fine.
    }
  }

  return (
    <aside className={styles.tip} aria-label="How the LMS buttons work">
      <p className={`hand ${styles.tipTitle}`}>How &ldquo;Submit on LMS&rdquo; works</p>
      <p>It opens that course&apos;s page on the LMS. If the CMS asks you to sign in first, sign in and tap Go to LMS, then come back here and tap the button again.</p>
      <button type="button" className={styles.tipClose} onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}
