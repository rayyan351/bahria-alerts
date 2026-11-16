"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import ui from "../../../components/ui.module.css";
import { api, ApiError } from "../../../lib/api";
import { currentSubscription } from "../../../lib/push-client";
import type { AccountStatus } from "../../../server/account";
import styles from "./settings.module.css";

const message = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");

/** One switch per course. Flips at once; flips back if the server says no. */
export function CourseList({ courses }: { courses: AccountStatus["courses"] }) {
  const [muted, setMuted] = useState(() => new Map(courses.map((c) => [c.id, c.muted])));
  const [error, setError] = useState<string | null>(null);

  async function toggle(id: string) {
    const next = !muted.get(id);
    setError(null);
    setMuted((m) => new Map(m).set(id, next));
    try {
      await api(`/api/courses/${id}`, { method: "PATCH", body: { muted: next } });
    } catch (err) {
      setMuted((m) => new Map(m).set(id, !next));
      setError(message(err));
    }
  }

  if (courses.length === 0) {
    return <p className={styles.quiet}>Your courses appear here after your first check.</p>;
  }

  return (
    <>
      <ul className={styles.courses}>
        {courses.map((c) => {
          const on = !muted.get(c.id);
          return (
            <li key={c.id}>
              <span className={styles.courseName}>{c.title}</span>
              <button type="button" role="switch" aria-checked={on} className={styles.switch} onClick={() => toggle(c.id)} aria-label={`Alerts for ${c.title}`}>
                <span className={styles.box} aria-hidden="true">
                  <svg viewBox="0 0 24 24" className={styles.tick}>
                    <path d="M4.5 12.5l5 5L19.5 7" />
                  </svg>
                </span>
                <span className={styles.switchText}>{on ? "On" : "Muted"}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function DeviceList({ devices, pushAvailable }: { devices: AccountStatus["devices"]; pushAvailable: boolean }) {
  const router = useRouter();
  const [list, setList] = useState(devices);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setError(null);
    try {
      await api("/api/push", { method: "DELETE", body: { id } });
      setList((l) => l.filter((d) => d.id !== id));
      // If it was this browser, forget the subscription here too.
      const sub = await currentSubscription();
      if (sub && list.length === 1) await sub.unsubscribe().catch(() => undefined);
      router.refresh();
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <>
      {list.length === 0 ? (
        <p className={styles.quiet}>No device gets notifications yet. You can still see every alert on the alerts page.</p>
      ) : (
        <ul className={styles.devices}>
          {list.map((d) => (
            <li key={d.id}>
              <div>
                <p className={styles.deviceName}>{d.label ?? "A device"}</p>
                <p className={styles.deviceMeta}>
                  {d.lastDeliveredAt ? `Last alert delivered ${new Date(d.lastDeliveredAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "No alert delivered yet"}
                </p>
              </div>
              <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => remove(d.id)}>
                Remove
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
      {pushAvailable && (
        <p className={styles.after}>
          <Link href="/setup" className={ui.link}>
            Turn on alerts on this device
          </Link>
        </p>
      )}
    </>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={ui.btn}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await api("/api/session", { method: "DELETE" }).catch(() => undefined);
        router.replace("/");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

const PHRASE = "delete my data";

export function DeleteData() {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toLowerCase() === PHRASE;

  if (!open) {
    return (
      <button type="button" className={`${ui.btn} ${ui.danger}`} onClick={() => setOpen(true)}>
        Delete my data
      </button>
    );
  }

  return (
    <form
      className={styles.deleteForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        setError(null);
        try {
          const sub = await currentSubscription();
          await api("/api/me", { method: "DELETE", body: { confirm: PHRASE } });
          await sub?.unsubscribe().catch(() => undefined);
          router.replace("/");
          router.refresh();
        } catch (err) {
          setError(message(err));
          setBusy(false);
        }
      }}
    >
      <p>
        This deletes your account, your sealed password, your devices, your attendance and results history and your personal alerts, straight away. It
        can&apos;t be undone. You can always sign up again later.
      </p>
      <div className={ui.field}>
        <label htmlFor={id} className={ui.fieldLabel}>
          Type <span className={styles.phrase}>{PHRASE}</span> to confirm
        </label>
        <input id={id} className={ui.input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </div>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button type="submit" className={`${ui.btn} ${ui.dangerSolid}`} disabled={!ready || busy}>
          {busy ? "Deleting" : "Delete my data"}
        </button>
        <button type="button" className={ui.link} onClick={() => setOpen(false)}>
          Keep my account
        </button>
      </div>
    </form>
  );
}
