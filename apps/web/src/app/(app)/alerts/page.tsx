import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { Chowkidar } from "../../../components/Chowkidar";
import { nextRound } from "../../../lib/rounds";
import { ago, whenLabel } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { listAlerts } from "../../../server/alerts";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { AlertList } from "./AlertList";
import styles from "./alerts.module.css";
import { DevicePrompt } from "./DevicePrompt";

export const metadata: Metadata = { title: "Your alerts" };
export const dynamic = "force-dynamic";

/** `?a=<alert id>`: opened from a notification, so that alert is brought into view and marked. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const { a } = await searchParams;
  const focus = typeof a === "string" && /^[0-9a-f-]{36}$/.test(a) ? a : null;

  const deps = getDeps();
  const now = deps.now();
  const [status, page] = await Promise.all([getAccountStatus(deps, session.userId), listAlerts(deps, session.userId)]);
  const round = nextRound(now);

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Your alerts</h1>
        <p className={styles.status}>
          {status.lastCheckedAt ? (
            <>
              Your account was checked <strong>{ago(new Date(status.lastCheckedAt), now)}</strong>. Next round {whenLabel(round, now)}.
            </>
          ) : (
            <>
              Your first check runs <strong>{whenLabel(round, now)}</strong>. Your courses and alerts appear after it.
            </>
          )}
        </p>
      </div>

      <AccountNotices status={status} what="Your attendance, results and reminders are" />
      <DevicePrompt />

      {page.alerts.length > 0 ? (
        <AlertList initial={page.alerts} next={page.next} now={now.getTime()} focus={focus} />
      ) : (
        <div className={styles.empty}>
          <div className={styles.emptyGuard} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={styles.emptyTitle}>All quiet on the LMS.</p>
          <p className={styles.emptyText}>
            Nothing has changed in your courses {status.lastCheckedAt ? "in the last 30 days" : "yet"}. When a teacher posts something, it shows up here and on your
            phone.
          </p>
        </div>
      )}
    </>
  );
}
