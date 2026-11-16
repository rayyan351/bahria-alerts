"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatPkt, isNight, nextRound } from "../lib/rounds";
import { Chowkidar } from "./Chowkidar";
import styles from "./Hero.module.css";
import { StickyNote, type NoteContent } from "./StickyNote";

/*
 * The one big moment: the watchman pops up, blows his whistle, and an alert lands on the page.
 * He knows Karachi's time: lantern after dark, and a live countdown to his real next round.
 * Tapping him blows the whistle again and shows another kind of alert.
 */

/** A ticking clock. `previewMs` (development only) shifts it, to review day and night. */
function useNow(startMs: number, previewMs: number | undefined): Date {
  const [now, setNow] = useState(() => new Date(previewMs ?? startMs));
  useEffect(() => {
    const offset = previewMs !== undefined ? previewMs - Date.now() : 0;
    const tick = () => setNow(new Date(Date.now() + offset));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [previewMs]);
  return now;
}

function countdown(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

export function Hero({ notes, serverNow, previewAt }: { notes: NoteContent[]; serverNow: number; previewAt?: number }) {
  const now = useNow(serverNow, previewAt);
  const night = isNight(now);
  const round = nextRound(now);
  const [whistling, setWhistling] = useState(false);
  const [noteIndex, setNoteIndex] = useState(-1);

  // The opening sequence, once.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setNoteIndex(0);
      return;
    }
    const t1 = window.setTimeout(() => setWhistling(true), 650);
    const t2 = window.setTimeout(() => setNoteIndex(0), 1050);
    const t3 = window.setTimeout(() => setWhistling(false), 2100);
    return () => [t1, t2, t3].forEach((t) => window.clearTimeout(t));
  }, []);

  const blow = () => {
    setWhistling(true);
    setNoteIndex((i) => (i + 1) % notes.length);
    window.setTimeout(() => setWhistling(false), 1400);
  };

  const note = noteIndex >= 0 ? notes[noteIndex] : undefined;

  return (
    <section className={`${styles.hero} ${night ? styles.night : ""}`} aria-labelledby="hero-title">
      {night && <div className={styles.stars} aria-hidden="true" />}
      <div className={styles.inner}>
        <div className={styles.copy}>
          <h1 id="hero-title" className={styles.title}>
            <span className={styles.line}>The LMS</span>
            <span className={styles.line}>won&apos;t tell you.</span>
            <span className={styles.line}>We will.</span>
          </h1>
          <p className={styles.lede}>
            Bahria Alerts checks your LMS and CMS every 30 minutes and pings your phone the moment something changes: a new assignment, an
            extended deadline, your attendance, your result.
          </p>
          <div className={styles.actions}>
            <Link href="/signin" className={styles.cta}>
              Sign in with your CMS account
            </Link>
            <p className={`hand ${styles.note}`}>Free, and made by a Bahria student.</p>
          </div>
        </div>

        <div className={styles.scene}>
          <div className={styles.bubble} aria-live="off">
            <p className="hand">{night ? "Jaagte raho! I'm up, you sleep." : "On duty. I'll check the LMS for you."}</p>
            <p className={styles.round}>
              <span>Next round at {formatPkt(round)}</span>
              <span className={styles.timer} suppressHydrationWarning>
                {countdown(round.getTime() - now.getTime())}
              </span>
            </p>
          </div>

          <button type="button" className={styles.watchman} onClick={blow} aria-label="Blow the whistle: show another example alert">
            <Chowkidar night={night} whistling={whistling} />
          </button>

          <div className={styles.noteSlot}>
            {note && (
              <div key={noteIndex} className={styles.landing}>
                <StickyNote note={note} tilt={noteIndex % 2 ? 4 : -4} live />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
