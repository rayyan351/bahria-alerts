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
      <ul className={`${ui.card} ${ui.list}`}>
        {list.length === 0 && (
          <li>
            <p className={`${ui.row} ${ui.muted}`}>No device gets notifications yet. Every alert still shows on the Alerts screen.</p>
          </li>
        )}
        {list.map((d) => (
          <li key={d.id}>
            <div className={ui.row}>
              <span className={ui.rowMain}>
                <span className={`${ui.rowTitle} ${ui.clip}`}>{d.label ?? "A device"}</span>
                <span className={ui.rowSub}>
                  {d.lastDeliveredAt ? `Last alert ${new Date(d.lastDeliveredAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Karachi" })}` : "No alert delivered yet"}
                </span>
              </span>
              <button type="button" className={`${ui.btn} ${ui.small}`} onClick={() => remove(d.id)}>
                Remove
              </button>
            </div>
          </li>
        ))}
        {pushAvailable && (
          <li>
            <Link href="/setup" className={ui.row}>
              <span className={`${ui.rowMain} ${styles.linkText}`}>Turn on alerts on this device</span>
            </Link>
          </li>
        )}
      </ul>
      {error && (
        <p className={ui.error} role="alert">
          {error}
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
      className={`${ui.btn} ${styles.leaveBtn}`}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await api("/api/session", { method: "DELETE" }).catch(() => undefined);
        router.replace("/");
        router.refresh();
      }}
    >
      {busy ? "Signing out" : "Sign out"}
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
      <button type="button" className={`${ui.btn} ${ui.danger} ${styles.leaveBtn}`} onClick={() => setOpen(true)}>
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
          Type <strong className={styles.phrase}>{PHRASE}</strong> to confirm
        </label>
        <input id={id} className={ui.input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </div>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.formRow}>
        <button type="submit" className={`${ui.btn} ${ui.dangerSolid}`} disabled={!ready || busy}>
          {busy ? "Deleting" : "Delete my data"}
        </button>
        <button type="button" className={ui.btn} onClick={() => setOpen(false)}>
          Keep my account
        </button>
      </div>
    </form>
  );
}
