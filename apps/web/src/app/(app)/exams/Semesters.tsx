"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import ui from "../../../components/ui.module.css";
import styles from "./exams.module.css";

/** One semester, already worded by the page (GPAs formatted on the server). */
export interface SemesterView {
  label: string;
  /** "3.33", or null until the result is posted. */
  gpa: string | null;
  /** The CGPA after this semester, formatted, or null. */
  cgpa: string | null;
  courses: { title: string; credits: number | null; grade: string | null }[];
}

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function plural(n: number, one: string) {
  return `${n} ${one}${n === 1 ? "" : "s"}`;
}

/** "9 courses, 16 credits": credits only when every course's are known. */
function summary(s: SemesterView): string {
  const known = s.courses.every((c) => c.credits !== null);
  const credits = s.courses.reduce((sum, c) => sum + (c.credits ?? 0), 0);
  return [plural(s.courses.length, "course"), known && s.courses.length > 0 ? plural(credits, "credit") : null].filter(Boolean).join(", ");
}

/**
 * Every semester in one list, hairlines between them. A row opens to its courses; the newest graded
 * semester starts open. Opening and closing animate with transform and opacity only: the rows below
 * slide from where they were (FLIP), and the opened courses fade in. Reduced motion: no animation.
 */
export function Semesters({ semesters }: { semesters: SemesterView[] }) {
  const firstGraded = semesters.find((s) => s.gpa !== null)?.label;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(firstGraded ? [firstGraded] : []));
  const listRef = useRef<HTMLDivElement>(null);
  const before = useRef<Map<Element, number> | null>(null);
  const baseId = useId();

  const toggle = (label: string) => {
    const nodes = listRef.current?.querySelectorAll("[data-flip]") ?? [];
    before.current = new Map([...nodes].map((n) => [n, n.getBoundingClientRect().top]));
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  useLayoutEffect(() => {
    const prev = before.current;
    before.current = null;
    if (!prev || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [el, top] of prev) {
      const dy = top - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5 || typeof el.animate !== "function") continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 340, easing: EASE });
    }
  }, [open]);

  return (
    <section className={`${styles.block} rise`} style={{ ["--i" as string]: 3 }} aria-labelledby={`${baseId}-title`}>
      <h2 id={`${baseId}-title`} className={styles.heading}>
        Semesters
      </h2>
      <div ref={listRef}>
        <ul className={styles.semesters}>
          {semesters.map((s, i) => {
            const isOpen = open.has(s.label);
            const panelId = `${baseId}-s${i}`;
            return (
              <li key={s.label} className={styles.semester} data-flip="">
                <button type="button" className={styles.semesterRow} aria-expanded={isOpen} aria-controls={panelId} onClick={() => toggle(s.label)}>
                  <span className={styles.semesterMain}>
                    <span className={styles.semesterName}>{s.label}</span>
                    <span className={styles.semesterSub}>{s.gpa !== null ? (s.cgpa !== null ? `CGPA ${s.cgpa} after this semester` : summary(s)) : summary(s)}</span>
                  </span>
                  {s.gpa !== null ? (
                    <span className={styles.gpa}>
                      <span className={styles.gpaLabel}>GPA</span> {s.gpa}
                    </span>
                  ) : (
                    <span className={styles.notPosted}>Results not posted</span>
                  )}
                  <svg className={styles.chevron} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                {isOpen ? (
                  <div id={panelId} className={styles.panel} role="region" aria-label={`${s.label} courses`}>
                    {s.courses.length > 0 ? (
                      <ul className={styles.courses}>
                        {s.courses.map((c, j) => (
                          <li key={`${c.title}-${j}`} className={styles.course}>
                            <span className={styles.courseName}>{c.title}</span>
                            {c.grade ? <span className={styles.grade}>{c.grade}</span> : null}
                            {c.credits !== null ? <span className={styles.courseCredits}>{plural(c.credits, "credit")}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={styles.semesterSub}>No courses listed for this semester yet.</p>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className={`${ui.footnote} ${styles.footnote}`} data-flip="">
          From your CMS Provisional Result page. Grades and GPAs here are provisional, exactly as the CMS shows them.
        </p>
      </div>
    </section>
  );
}
