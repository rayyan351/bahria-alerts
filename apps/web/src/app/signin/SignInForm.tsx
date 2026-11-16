"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Chowkidar } from "../../components/Chowkidar";
import ui from "../../components/ui.module.css";
import { api, ApiError } from "../../lib/api";
import styles from "./signin.module.css";

const CAMPUSES = [
  { id: "2", name: "Karachi" },
  { id: "1", name: "Islamabad E-8" },
  { id: "9", name: "Islamabad H-11" },
  { id: "3", name: "Lahore" },
];

/** Groups digits as they're typed: 02-134241-055. On blur, a 5- or 7-digit middle part is respected. */
export function formatEnrollment(raw: string, final = false): string {
  if (!/^[\d\s-]*$/.test(raw)) return raw;
  const d = raw.replace(/\D/g, "").slice(0, 12);
  if (final && (d.length === 10 || d.length === 12)) return `${d.slice(0, 2)}-${d.slice(2, d.length - 3)}-${d.slice(-3)}`;
  if (d.length <= 2) return d;
  if (d.length <= 8) return `${d.slice(0, 2)}-${d.slice(2)}`;
  return `${d.slice(0, 2)}-${d.slice(2, 8)}-${d.slice(8)}`;
}

type Mood = "idle" | "shy" | "checking" | "error" | "in";

const SAYS: Record<Mood, string> = {
  idle: "Same login as the CMS. I'll check it with them once.",
  shy: "Not looking. Promise.",
  checking: "Checking with the CMS…",
  error: "Hmm. Have a look at the note below.",
  in: "You're in. Let's set up your alerts.",
};

export function SignInForm() {
  const router = useRouter();
  const ids = { enrollment: useId(), password: useId(), campus: useId(), error: useId() };
  const [enrollment, setEnrollment] = useState("");
  const [password, setPassword] = useState("");
  const [campusId, setCampusId] = useState("2");
  const [show, setShow] = useState(false);
  const [pwFocus, setPwFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  const mood: Mood = done ? "in" : busy ? "checking" : error ? "error" : pwFocus && !show ? "shy" : "idle";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const value = formatEnrollment(enrollment, true);
    setEnrollment(value);
    if (!value.trim() || !password) {
      setError({ code: "MISSING", message: !value.trim() ? "Enter your enrollment number." : "Enter your CMS password." });
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ isNew: boolean }>("/api/session", { method: "POST", body: { enrollment: value, password, campusId } });
      setDone(true);
      setPassword("");
      router.replace(res.isNew ? "/setup" : "/alerts");
      router.refresh();
    } catch (err) {
      const e2 = err instanceof ApiError ? err : new ApiError(0, "UNEXPECTED", "Something went wrong. Please try again.");
      const wait = e2.retryAfter ? ` You can try again in ${Math.ceil(e2.retryAfter / 60)} min.` : "";
      setError({ code: e2.code, message: e2.message + wait });
      if (e2.code === "WRONG_PASSWORD") setPassword("");
      setBusy(false);
    }
  }

  return (
    <div className={styles.layout}>
      <div className={styles.copy}>
        <h1 className={styles.title}>Sign in with your CMS account</h1>
        <p className={styles.lede}>The enrollment number and password you use on cms.bahria.edu.pk. Nothing new to remember.</p>

        <form className={styles.form} onSubmit={submit} noValidate aria-describedby={error ? ids.error : undefined}>
          <div className={ui.field}>
            <label htmlFor={ids.enrollment} className={ui.fieldLabel}>
              Enrollment number
            </label>
            <input
              id={ids.enrollment}
              className={ui.input}
              name="username"
              inputMode="numeric"
              autoComplete="username"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="02-134241-055"
              value={enrollment}
              onChange={(e) => setEnrollment(formatEnrollment(e.target.value))}
              onBlur={() => setEnrollment((v) => formatEnrollment(v, true))}
              aria-invalid={error?.code === "BAD_ENROLLMENT" || error?.code === "WRONG_PASSWORD" || undefined}
              disabled={busy}
            />
          </div>

          <div className={ui.field}>
            <label htmlFor={ids.password} className={ui.fieldLabel}>
              CMS password
            </label>
            <div className={styles.passwordRow}>
              <input
                id={ids.password}
                className={ui.input}
                name="password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={() => setPwFocus(true)}
                onBlur={() => setPwFocus(false)}
                aria-invalid={error?.code === "WRONG_PASSWORD" || undefined}
                disabled={busy}
              />
              <button type="button" className={styles.reveal} onClick={() => setShow((s) => !s)} aria-pressed={show} disabled={busy}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div className={ui.field}>
            <label htmlFor={ids.campus} className={ui.fieldLabel}>
              Campus
            </label>
            <select id={ids.campus} className={ui.select} value={campusId} onChange={(e) => setCampusId(e.target.value)} disabled={busy}>
              {CAMPUSES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <p id={ids.error} className={ui.error} role="alert">
              {error.message}
            </p>
          )}

          <button type="submit" className={`${ui.btn} ${ui.primary} ${ui.wide}`} disabled={busy}>
            {busy ? (
              <>
                <span className={ui.spinner} aria-hidden="true" /> Checking with the CMS
              </>
            ) : (
              "Sign in"
            )}
          </button>

          <p className={styles.fine}>
            We check your password with the CMS once, then seal it with a key this website doesn&apos;t have. It can&apos;t be read back.{" "}
            <a href="/#sealed" className={ui.link}>
              How it&apos;s kept safe
            </a>
          </p>
        </form>
      </div>

      <div className={styles.side} aria-hidden="true">
        <p key={mood} className={`hand ${styles.says}`}>
          {SAYS[mood]}
        </p>
        <div className={`${styles.guard} ${mood === "checking" ? styles.checking : ""} ${mood === "in" ? styles.happy : ""}`}>
          <Chowkidar eyesClosed={mood === "shy"} whistling={mood === "in"} />
        </div>
      </div>
    </div>
  );
}
