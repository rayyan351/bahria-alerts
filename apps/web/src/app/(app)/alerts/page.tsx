import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { Chowkidar } from "../../../components/Chowkidar";
import ui from "../../../components/ui.module.css";
import { nextRound } from "../../../lib/rounds";
import { ago, whenLabel } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { listAlerts } from "../../../server/alerts";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { AlertList } from "./AlertList";
import { DevicePrompt } from "./DevicePrompt";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

/** `?a=<alert id>`: opened from a notification, so that alert is brought into view and opened. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const { a } = await searchParams;
  const focus = typeof a === "string" && /^[0-9a-f-]{36}$/.test(a) ? a : null;

  const deps = getDeps();
  const now = deps.now();
  const [status, page] = await Promise.all([getAccountStatus(deps, session.userId), listAlerts(deps, session.userId)]);
  const round = nextRound(now);

  const checked = status.lastCheckedAt
    ? `Checked ${ago(new Date(status.lastCheckedAt), now)} · next check ${whenLabel(round, now)}`
    : `Your first check runs ${whenLabel(round, now)}`;

  return (
    <>
      <AccountNotices status={status} what="Your attendance, results and reminders are" />
      <DevicePrompt />

      {page.alerts.length > 0 ? (
        <AlertList initial={page.alerts} next={page.next} now={now.getTime()} focus={focus} checked={checked} />
      ) : (
        <>
          <header className={ui.pageHead}>
            <h1 className={ui.pageTitle}>Alerts</h1>
          </header>
          <div className={`${ui.card} ${ui.empty}`}>
            <div className={ui.emptyArt} aria-hidden="true">
              <Chowkidar />
            </div>
            <p className={ui.emptyTitle}>All quiet on the LMS</p>
            <p className={ui.emptyText}>
              Nothing has changed in your courses {status.lastCheckedAt ? "in the last 30 days" : "yet"}. When a teacher posts something, it shows up here and on your phone.
            </p>
          </div>
          <p className={ui.footnote}>{checked}</p>
        </>
      )}
    </>
  );
}
