"use client";

import type { CourseAnswerSet, SurveyPreset, SurveyPrefs } from "@bahria-alerts/core";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import type { SurveyPreview, SurveysView } from "../../../server/surveys";
import styles from "./surveys.module.css";

const message = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
const SOURCE: Record<string, string> = { yours: "your answer", attendance: "from your attendance", about: "about you" };

/** Drops empty values, so a cleared box falls back to the preset (or to "no comment"). */
function setKey(map: Record<string, string> | undefined, key: string, value: string): Record<string, string> {
  const next = { ...map };
  if (value.trim()) next[key] = value;
  else delete next[key];
  return next;
}

export function SurveySetup({ view, cmsUrl }: { view: SurveysView; cmsUrl: string }) {
  const router = useRouter();
  const filling = view.mode === "auto" && view.confirmedAt !== null && view.stoppedReason === null;
  const [choice, setChoice] = useState<"manual" | "auto">(view.mode);
  const [editing, setEditing] = useState(!filling);
  const [prefs, setPrefs] = useState<SurveyPrefs>(view.prefs);
  const [preview, setPreview] = useState<SurveyPreview[] | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const presetLabel = (id: SurveyPreset) => view.presets.find((p) => p.id === id)?.label ?? id;
  const courses = useMemo(() => [...new Map(view.pending.map((p) => [p.courseKey, p.course])).entries()], [view.pending]);
  const comments = view.forms.flatMap((f) => f.groups.flatMap((g) => g.questions.filter((q) => q.role === "text").map((q) => ({ ...q, kind: f.kind }))));

  /** Any change to the answers means the old preview no longer shows what would be sent. */
  const update = (fn: (p: SurveyPrefs) => SurveyPrefs) => {
    setPrefs(fn);
    setPreview(null);
    setAgreed(false);
    setError(null);
  };
  const setCourse = (key: string, fn: (c: CourseAnswerSet) => CourseAnswerSet) =>
    update((p) => {
      const next = fn(p.courses[key] ?? {});
      const courses = { ...p.courses };
      const empty = !next.preset && !Object.keys(next.picks ?? {}).length && !Object.keys(next.comments ?? {}).length;
      if (empty) delete courses[key];
      else courses[key] = next;
      return { ...p, courses };
    });

  async function save(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/surveys", { method: "PUT", body });
      router.refresh();
      return true;
    } catch (err) {
      setError(message(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function review() {
    if (view.needsAbout && !view.about.every((q) => prefs.about?.[q.key])) return setError("Answer the “About you” questions first: the course evaluation asks them.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ surveys: SurveyPreview[] }>("/api/surveys/preview", { method: "POST", body: { prefs } });
      setPreview(res.surveys);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (await save({ mode: "auto", prefs, confirm: true })) {
      setEditing(false);
      setPreview(null);
      setAgreed(false);
    }
  }

  // ---------- Filling is on: a summary and two ways out ----------
  if (filling && !editing) {
    const own = Object.keys(prefs.base.picks ?? {}).length;
    const tweaked = Object.keys(prefs.courses).length;
    return (
      <section className={`${ui.card} ${ui.cardPad} ${styles.on} rise`} aria-labelledby="on-title">
        <span className={`${ui.pill} ${ui.pillGood}`}>On</span>
        <h2 id="on-title" className={styles.onTitle}>
          Bahria Alerts fills your surveys
        </h2>
        <p className={ui.muted}>
          {presetLabel(prefs.base.preset)}
          {own ? `, with your own answer on ${own} ${own === 1 ? "question" : "questions"}` : ""}
          {tweaked ? `, different for ${tweaked} ${tweaked === 1 ? "course" : "courses"}` : ""}. Waiting surveys are sent at your next checks, one at a time.
        </p>
        <div className={styles.actions}>
          <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => setEditing(true)}>
            Change answers
          </button>
          <button type="button" className={`${ui.btn} ${ui.small}`} disabled={busy} onClick={() => save({ mode: "manual" }).then((ok) => ok && setChoice("manual"))}>
            Stop, I&apos;ll fill them myself
          </button>
        </div>
        {error ? <p className={ui.error} role="alert">{error}</p> : null}
      </section>
    );
  }

  return (
    <>
      <div className={`${ui.segments} ${styles.choice} rise`} role="tablist" aria-label="How to fill your surveys">
        <button type="button" role="tab" className={ui.segment} aria-selected={choice === "manual"} onClick={() => setChoice("manual")}>
          I&apos;ll fill them myself
        </button>
        <button type="button" role="tab" className={ui.segment} aria-selected={choice === "auto"} onClick={() => setChoice("auto")}>
          Fill them for me
        </button>
      </div>

      {choice === "manual" ? (
        <section className={`${ui.card} ${ui.cardPad} ${styles.stack}`}>
          <p className={ui.muted}>
            Fill each survey on the CMS, under Quality Assurance. Once they&apos;re all done your LMS opens again, and Bahria Alerts carries on by itself.
          </p>
          <div className={styles.actions}>
            <a className={`${ui.btn} ${ui.primary} ${ui.small}`} href={cmsUrl} target="_blank" rel="noopener noreferrer">
              Open the CMS
            </a>
            {view.mode === "auto" ? (
              <button type="button" className={`${ui.btn} ${ui.small}`} disabled={busy} onClick={() => save({ mode: "manual" })}>
                Turn filling off
              </button>
            ) : null}
          </div>
          {error ? <p className={ui.error} role="alert">{error}</p> : null}
        </section>
      ) : (
        <>
          <Section title="How to answer" hint="For every agree/disagree question. You can change single questions below.">
            <div className={`${ui.card} ${styles.options}`} role="radiogroup" aria-label="Answers">
              {view.presets.map((p) => (
                <label key={p.id} className={styles.option}>
                  <input type="radio" name="preset" checked={prefs.base.preset === p.id} onChange={() => update((x) => ({ ...x, base: { ...x.base, preset: p.id } }))} />
                  <span>
                    <span className={styles.optionTitle}>{p.label}</span>
                    <span className={styles.optionSub}>{p.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </Section>

          {view.needsAbout ? (
            <Section title="About you" hint="The course evaluation asks these. They're only sent to the CMS.">
              <div className={`${ui.card} ${ui.cardPad} ${styles.fields}`}>
                {view.about.map((q) => (
                  <Select
                    key={q.key}
                    label={q.label}
                    value={prefs.about?.[q.key] ?? ""}
                    placeholder="Choose"
                    options={q.options.map((o) => [o, o])}
                    onChange={(v) =>
                      update((x) => {
                        const about = { ...(x.about ?? {}), [q.key]: v } as Record<string, string>;
                        // Stored only once every question has an answer; until then the draft lives in a partial object.
                        return { ...x, about: about as SurveyPrefs["about"] };
                      })
                    }
                  />
                ))}
              </div>
            </Section>
          ) : null}

          <Section title="Your attendance" hint="The course evaluation asks how many classes you attended.">
            <div className={`${ui.card} ${ui.cardPad}`}>
              <Select
                label="Answer with"
                value={prefs.attendance}
                options={[["auto", "My real attendance in that course"], ...view.attendanceBands.map((b): [string, string] => [b, b])]}
                onChange={(v) => update((x) => ({ ...x, attendance: v as SurveyPrefs["attendance"] }))}
              />
            </div>
          </Section>

          {courses.length > 0 ? (
            <Section title="Different for a course" hint="Optional. Everything else stays as above.">
              <ul className={`${ui.card} ${styles.courses}`}>
                {courses.map(([key, name]) => {
                  const c = prefs.courses[key];
                  return (
                    <li key={key}>
                      <details className={styles.course} open={c !== undefined ? true : undefined}>
                        <summary className={styles.courseHead}>
                          <span className={ui.clamp2}>{name}</span>
                          <span className={styles.courseState}>{c?.preset ? presetLabel(c.preset) : c ? "Comments" : "Same as above"}</span>
                        </summary>
                        <div className={styles.courseBody}>
                          <Select
                            label="Answers"
                            value={c?.preset ?? ""}
                            options={[["", "Same as above"], ...view.presets.map((p): [string, string] => [p.id, p.label])]}
                            onChange={(v) =>
                              setCourse(key, ({ preset: _old, ...rest }) => (v ? { ...rest, preset: v as SurveyPreset } : rest))
                            }
                          />
                          {comments.map((q) => (
                            <Comment key={q.key} label={q.text} max={q.maxLength} value={c?.comments?.[q.key] ?? ""} onChange={(v) => setCourse(key, (x) => ({ ...x, comments: setKey(x.comments, q.key, v) }))} />
                          ))}
                        </div>
                      </details>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {view.forms.length > 0 ? (
            <Section title="Single questions" hint="Optional. Pick your own answer for any question, for every course.">
              <div className={styles.forms}>
                {view.forms.map((f) => (
                  <details key={f.formName} className={`${ui.card} ${styles.form}`}>
                    <summary className={styles.formHead}>
                      {f.kind}
                      <span className={styles.courseState}>{f.groups.reduce((n, g) => n + g.questions.length, 0)} questions</span>
                    </summary>
                    <div className={styles.formBody}>
                      {f.groups.map((g) => (
                        <fieldset key={g.name} className={styles.group}>
                          <legend>{g.name}</legend>
                          {g.questions.map((q) =>
                            q.role === "text" ? (
                              <Comment key={q.key} label={`${q.number}. ${q.text}`} max={q.maxLength} value={prefs.base.comments?.[q.key] ?? ""} onChange={(v) => update((x) => ({ ...x, base: { ...x.base, comments: setKey(x.base.comments, q.key, v) } }))} />
                            ) : q.role === "likert" || q.role === "other" ? (
                              <Select
                                key={q.key}
                                label={`${q.number}. ${q.text}`}
                                value={prefs.base.picks?.[q.key] ?? ""}
                                options={[["", q.role === "likert" ? "As chosen above" : "Leave unanswered"], ...q.options.map((o): [string, string] => [o, o])]}
                                onChange={(v) => update((x) => ({ ...x, base: { ...x.base, picks: setKey(x.base.picks, q.key, v) } }))}
                              />
                            ) : (
                              <p key={q.key} className={styles.auto}>
                                {q.number}. {q.text} <span>{q.role === "attendance" ? "Your attendance" : "About you"}</span>
                              </p>
                            ),
                          )}
                        </fieldset>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            </Section>
          ) : (
            <p className={`${ui.muted} ${styles.note}`}>The questions show up here after your next check reads a survey.</p>
          )}

          {preview ? (
            <Review preview={preview} agreed={agreed} setAgreed={setAgreed} busy={busy} onStart={start} />
          ) : (
            <div className={styles.footer}>
              <button type="button" className={`${ui.btn} ${ui.primary} ${ui.wide}`} disabled={busy} onClick={review}>
                {busy ? "Checking…" : "Review the answers"}
              </button>
              {filling ? (
                <button type="button" className={`${ui.btn} ${ui.wide}`} onClick={() => {
                    setPrefs(view.prefs);
                    setEditing(false);
                    setError(null);
                  }}
                >
                  Keep the current answers
                </button>
              ) : null}
            </div>
          )}
          {error ? <p className={`${ui.error} ${styles.note}`} role="alert">{error}</p> : null}
        </>
      )}
    </>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className={ui.section} aria-labelledby={id}>
      <h2 id={id} className={ui.sectionTitle}>
        {title}
      </h2>
      <p className={styles.hint}>{hint}</p>
      {children}
    </section>
  );
}

function Select({ label, value, options, onChange, placeholder }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; placeholder?: string }) {
  const id = useId();
  return (
    <div className={ui.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select id={id} className={ui.select} value={value} onChange={(e) => onChange(e.target.value)}>
        {placeholder && !value ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function Comment({ label, value, max, onChange }: { label: string; value: string; max: number | null; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className={ui.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <textarea id={id} className={`${ui.input} ${styles.textarea}`} rows={2} maxLength={Math.min(max ?? 1000, 1000)} value={value} placeholder="Left empty" onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Every survey, exactly as it would be sent, then the explicit go-ahead. */
function Review({ preview, agreed, setAgreed, busy, onStart }: { preview: SurveyPreview[]; agreed: boolean; setAgreed: (v: boolean) => void; busy: boolean; onStart: () => void }) {
  const blocked = preview.filter((s) => s.unanswerable.length > 0);
  return (
    <section className={ui.section} aria-labelledby="review-title">
      <h2 id="review-title" className={ui.sectionTitle}>
        Check before anything is sent
      </h2>
      <p className={styles.hint}>
        {preview.length === 0 ? "Nothing is waiting right now. Your choice is kept for when surveys open." : `${preview.length} ${preview.length === 1 ? "survey" : "surveys"}, exactly as they'd be sent. Tap one to read it.`}
      </p>
      {preview.length > 0 ? (
        <ul className={`${ui.card} ${styles.courses}`}>
          {preview.map((s) => (
            <li key={s.key}>
              <details className={styles.course}>
                <summary className={styles.courseHead}>
                  <span className={ui.clamp2}>
                    {s.course} <span className={styles.kind}>· {s.kind}</span>
                  </span>
                  {s.unanswerable.length > 0 ? <span className={`${ui.pill} ${ui.pillBad}`}>{s.unanswerable.length} missing</span> : <span className={styles.courseState}>{s.lines.length} answers</span>}
                </summary>
                <ol className={styles.lines}>
                  {s.lines.map((l) => (
                    <li key={l.number}>
                      <span className={styles.q}>
                        {l.number}. {l.text}
                      </span>
                      <span className={l.answer ? styles.a : styles.none}>
                        {l.answer ?? (s.unanswerable.some((u) => u.number === l.number) ? "Needs an answer" : "Left empty")}
                        {SOURCE[l.source] ? <span className={styles.source}> · {SOURCE[l.source]}</span> : null}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          ))}
        </ul>
      ) : null}
      {blocked.length > 0 ? (
        <p className={`${ui.error} ${styles.note}`} role="alert">
          {blocked.length === 1 ? "One survey has" : `${blocked.length} surveys have`} questions without an answer. Answer them above, then review again.
        </p>
      ) : (
        <div className={styles.footer}>
          <label className={styles.agree}>
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I&apos;ve checked these answers. Send my surveys with them, in my name.</span>
          </label>
          <button type="button" className={`${ui.btn} ${ui.primary} ${ui.wide}`} disabled={!agreed || busy} onClick={onStart}>
            {busy ? "Saving…" : "Start filling"}
          </button>
        </div>
      )}
    </section>
  );
}
