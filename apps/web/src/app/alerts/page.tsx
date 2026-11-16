import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../components/AppShell";
import { Chowkidar } from "../../components/Chowkidar";
import ui from "../../components/ui.module.css";
import { nextRound } from "../../lib/rounds";
import { ago, whenLabel } from "../../lib/time";
import { getAccountStatus } from "../../server/account";
import { listAlerts } from "../../server/alerts";
import { getDeps } from "../../server/deps";
import { pageSession } from "../../server/page-session";
import { AlertList } from "./AlertList";
import styles from "./alerts.module.css";
import { DevicePrompt } from "./DevicePrompt";

export const metadata: Metadata = { title: "Your alerts" };
export const dynamic = "force-dynamic";

export default async function AlertsPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const [status, page] = await Promise.all([getAccountStatus(deps, session.userId), listAlerts(deps, session.userId)]);
  const round = nextRound(now);
  const paused = status.status !== "active";

  return (
    <AppShell>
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

      {paused && (
        <div className={`${ui.notice} ${styles.problem}`} role="status">
          <p>
            <strong>{status.status === "wrong_password" ? "The CMS rejected your saved password." : "Please sign in again."}</strong> Your attendance, results
            and reminders are paused until you do. Class alerts keep coming.
          </p>
          <Link href="/signin" className={`${ui.btn} ${ui.primary} ${ui.small}`}>
            Sign in again
          </Link>
        </div>
      )}
      {status.surveyLocked && (
        <div className={`${ui.notice} ${styles.problem}`} role="status">
          <p>
            <strong>Teacher surveys are blocking your LMS.</strong> Fill them on the CMS and your own checks pick up again by themselves. Class alerts keep coming.
          </p>
        </div>
      )}

      <DevicePrompt />

      {page.alerts.length > 0 ? (
        <AlertList initial={page.alerts} next={page.next} now={now.getTime()} />
      ) : (
        <div className={styles.empty}>
          <div className={styles.emptyGuard} aria-hidden="true">
            <Chowkidar />
          </div>
          <p className={styles.emptyTitle}>All quiet on the LMS.</p>
          <p className={styles.emptyText}>
            Nothing has changed in your courses {status.lastCheckedAt ? "in the last 30 days" : "yet"}. When something does, it shows up here and on your phone.
          </p>
        </div>
      )}
    </AppShell>
  );
}
