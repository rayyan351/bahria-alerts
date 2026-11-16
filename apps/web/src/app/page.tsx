import { describeEvent, type DescribableEvent } from "@bahria-alerts/core";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Glyph } from "../components/Glyph";
import { Hero } from "../components/Hero";
import { Wordmark } from "../components/Wordmark";
import { isNight } from "../lib/rounds";
import { pageSession } from "../server/page-session";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const HOUR = 3_600_000;

/** Real alert kinds, worded by the same code that words the real notifications. */
function examples(now: Date): DescribableEvent[] {
  const at = (h: number) => new Date(now.getTime() + h * HOUR).toISOString();
  return [
    { kind: "item_created", payload: { itemType: "assignment", title: "Lab 10: Pipelining", courseTitle: "COAL Lab", deadline: at(74) } },
    { kind: "reminder_3h", payload: { title: "Assignment 3: Linked Lists", courseTitle: "Data Structures & Algorithms", deadline: at(2) } },
    { kind: "deadline_changed", payload: { title: "Assignment 2", courseTitle: "Probability & Statistics", from: at(-2), to: at(46), extension: { missingOnly: true } } },
    { kind: "attendance_marked", payload: { courseTitle: "Linear Algebra", presentDelta: 1.5, absentDelta: 0, presentHours: 27, totalHours: 30, percentage: 90 } },
    { kind: "result_posted", payload: { courseTitle: "Programming Fundamentals", grade: "A-" } },
    { kind: "solution_released", payload: { itemType: "quiz", title: "Quiz 2", courseTitle: "Discrete Structures", fileName: "Quiz2-Solution.pdf" } },
  ];
}

const CATCHES: { glyph: Parameters<typeof Glyph>[0]["name"]; what: string; how: string }[] = [
  { glyph: "assignment", what: "New assignments", how: "with the deadline in plain words, like “Sat 17 Oct, midnight”." },
  { glyph: "deadline", what: "Deadlines that move", how: "extended, pulled forward, or extended only for people who haven't submitted." },
  { glyph: "reminder", what: "24-hour and 3-hour reminders", how: "and they skip you once your own LMS shows you've submitted." },
  { glyph: "file", what: "Re-uploaded files and released solutions", how: "so you never work from last week's version." },
  { glyph: "lecture", what: "New lecture notes", how: "the week and the file names, as they appear." },
  { glyph: "present", what: "Your attendance", how: "every class marked, with a warning when you drop below 75%." },
  { glyph: "result", what: "Your results", how: "the grade, the moment it's posted on the CMS." },
];

const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Is this run by Bahria University?",
    a: "No. It's a student project. It reads the same LMS and CMS pages you see, and it never changes anything on them. Always double-check a deadline on the LMS.",
  },
  {
    q: "Why does it need my CMS password?",
    a: "Your attendance, results and submissions are only visible when signed in as you. The website seals your password with a key it doesn't have, so it can't read it back. Only the checker can open it, for the moment it signs in.",
  },
  {
    q: "Does it ever submit anything?",
    a: "Never. The only thing it fills in is the CMS sign-in form. It doesn't touch assignments, and it doesn't fill teacher surveys.",
  },
  {
    q: "I use an iPhone. Will it work?",
    a: "Yes, on iOS 16.4 or newer. Open the site in Safari, tap Share, then “Add to Home Screen”, and turn on alerts from the icon it adds. Apple only allows notifications that way.",
  },
  {
    q: "What if I change my CMS password?",
    a: "After two rejected tries it stops, so your account never gets locked, and tells you. Sign in here again with the new password and it carries on.",
  },
  {
    q: "Can I leave?",
    a: "Any time. “Delete my data” in settings removes your account, your sealed password and everything we stored about you, at once.",
  },
];

export default async function Home({ searchParams }: { searchParams: Promise<{ at?: string }> }) {
  if (await pageSession()) redirect("/alerts");
  // Development only: ?at=2026-11-16T10:00:00Z previews the page at another time of day.
  const at = process.env.NODE_ENV === "development" ? (await searchParams).at : undefined;
  const preview = at && !Number.isNaN(Date.parse(at)) ? new Date(at) : undefined;
  const now = preview ?? new Date();
  const notes = examples(now).map((e) => describeEvent(e, { now, attendanceWarnBelow: 75 }));

  return (
    <>
      <header className={`${styles.top} ${isNight(now) ? styles.night : ""}`}>
        <Wordmark />
        <Link href="/signin" className={styles.topLink}>
          Sign in
        </Link>
      </header>

      <main>
        <Hero notes={notes} serverNow={now.getTime()} {...(preview ? { previewAt: preview.getTime() } : {})} />

        <section className={styles.section} aria-labelledby="catches">
          <div className={styles.head}>
            <h2 id="catches" className={styles.h2}>
              What he keeps an eye on
            </h2>
            <p className={`hand ${styles.aside}`}>The LMS sends none of these. Not one.</p>
          </div>
          <ul className={styles.catches}>
            {CATCHES.map((c) => (
              <li key={c.what}>
                <Glyph name={c.glyph} className={styles.catchGlyph} />
                <p>
                  <strong>{c.what}</strong> {c.how}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.section} aria-labelledby="how">
          <div className={styles.head}>
            <h2 id="how" className={styles.h2}>
              Two minutes to set up
            </h2>
          </div>
          <ol className={styles.steps}>
            <li>
              <span className={`hand ${styles.num}`} aria-hidden="true">1</span>
              <div>
                <h3>Sign in with your CMS account</h3>
                <p>Your enrollment number and the password you already use. We check it with the CMS once, then seal it.</p>
              </div>
            </li>
            <li>
              <span className={`hand ${styles.num}`} aria-hidden="true">2</span>
              <div>
                <h3>Turn on alerts on your phone</h3>
                <p>One tap on Android and computers. On iPhone, add the site to your Home Screen first; we show you how.</p>
              </div>
            </li>
            <li>
              <span className={`hand ${styles.num}`} aria-hidden="true">3</span>
              <div>
                <h3>Stop refreshing the LMS</h3>
                <p>Your courses are found automatically. Alerts arrive within 30 minutes of a change, and every 2 hours overnight.</p>
              </div>
            </li>
          </ol>
        </section>

        <section className={`${styles.section} ${styles.sealed}`} aria-labelledby="sealed">
          <div className={styles.seal} aria-hidden="true">
            <span className="hand">sealed</span>
          </div>
          <div>
            <h2 id="sealed" className={styles.h2}>
              Your password, sealed
            </h2>
            <ul className={styles.facts}>
              <li>Sealed with X25519 and AES-256-GCM, bound to your enrollment number.</li>
              <li>The website holds only the key that seals. It can&apos;t read your password back.</li>
              <li>The checker opens it for the moment it signs in, and only ever reads pages.</li>
              <li>Two wrong answers from the CMS and it stops trying, so your account is never locked.</li>
            </ul>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="faq">
          <div className={styles.head}>
            <h2 id="faq" className={styles.h2}>
              Questions
            </h2>
          </div>
          <div className={styles.faq}>
            {QUESTIONS.map((x) => (
              <details key={x.q}>
                <summary>{x.q}</summary>
                <p>{x.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={styles.final}>
          <p className={styles.finalLine}>Close the LMS tab. He&apos;s got it.</p>
          <Link href="/signin" className={styles.finalCta}>
            Sign in with your CMS account
          </Link>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>Bahria Alerts is a student project. It isn&apos;t run by or affiliated with Bahria University.</p>
      </footer>
    </>
  );
}
