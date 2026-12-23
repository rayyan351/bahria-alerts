import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import ui from "../../../components/ui.module.css";
import { ago } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { Chevron } from "../courses/Chevron";
import { DeleteData, DeviceList, SignOutButton } from "./SettingsParts";
import styles from "./settings.module.css";
import { WidgetConnect } from "./WidgetConnect";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, { text: string; good: boolean }> = {
  active: { text: "Connected", good: true },
  wrong_password: { text: "Paused: password rejected", good: false },
  needs_signin: { text: "Paused: sign in again", good: false },
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const status = await getAccountStatus(deps, session.userId);
  const now = deps.now();
  const state = STATUS[status.status] ?? { text: status.status, good: false };
  const needsApp = (await searchParams).widget === "get-app";

  return (
    <>
      <header className={ui.pageHead}>
        <h1 className={ui.pageTitle}>Settings</h1>
      </header>

      <section aria-labelledby="account">
        <h2 id="account" className={ui.sectionTitle}>
          Your CMS account
        </h2>
        <ul className={`${ui.card} ${ui.list}`}>
          <li>
            <div className={ui.row}>
              <span className={ui.rowMain}>Enrollment</span>
              <span className={styles.value}>{status.enrollment}</span>
            </div>
          </li>
          <li>
            <div className={ui.row}>
              <span className={ui.rowMain}>Status</span>
              <span className={`${ui.pill} ${state.good ? ui.pillGood : ui.pillBad}`}>{state.text}</span>
            </div>
          </li>
          <li>
            <div className={ui.row}>
              <span className={ui.rowMain}>Last checked</span>
              <span className={styles.value}>{status.lastCheckedAt ? ago(new Date(status.lastCheckedAt), now) : "Not yet"}</span>
            </div>
          </li>
          <li>
            <Link href="/signin" className={ui.row}>
              <span className={ui.rowMain}>
                <span className={ui.rowTitle}>Changed your CMS password?</span>
                <span className={ui.rowSub}>Sign in again with the new one</span>
              </span>
              <Chevron />
            </Link>
          </li>
        </ul>
      </section>

      <section className={ui.section} aria-labelledby="devices">
        <h2 id="devices" className={ui.sectionTitle}>
          Devices that get alerts
        </h2>
        <DeviceList devices={status.devices} pushAvailable={status.pushAvailable} />
      </section>

      <section className={ui.section} aria-labelledby="courses">
        <h2 id="courses" className={ui.sectionTitle}>
          Course alerts
        </h2>
        <ul className={`${ui.card} ${ui.list}`}>
          <li>
            <Link href="/courses" className={ui.row}>
              <span className={ui.rowMain}>
                <span className={ui.rowTitle}>Mute or unmute a course</span>
                <span className={ui.rowSub}>
                  {status.courses.filter((c) => c.muted).length > 0
                    ? `${status.courses.filter((c) => c.muted).length} muted. Open a course to change it.`
                    : "Open a course in Courses to change it."}
                </span>
              </span>
              <Chevron />
            </Link>
          </li>
        </ul>
      </section>

      <section className={ui.section} aria-labelledby="surveys">
        <h2 id="surveys" className={ui.sectionTitle}>
          Teacher surveys
        </h2>
        <ul className={`${ui.card} ${ui.list}`}>
          <li>
            <Link href="/surveys" className={ui.row}>
              <span className={ui.rowMain}>
                <span className={ui.rowTitle}>Fill them yourself, or let us</span>
                <span className={ui.rowSub}>{status.surveyLocked ? "Surveys are blocking your LMS right now" : "Choose answers before surveys open"}</span>
              </span>
              <Chevron />
            </Link>
          </li>
        </ul>
      </section>

      <section className={ui.section} aria-labelledby="widget-title" id="widget">
        <h2 id="widget-title" className={ui.sectionTitle}>
          Home screen widget (Android)
        </h2>
        <div className={`${ui.card} ${ui.cardPad}`}>
          <WidgetConnect widgets={status.widgets} needsApp={needsApp} />
        </div>
      </section>

      <section className={ui.section} aria-labelledby="leave">
        <h2 id="leave" className={ui.sectionTitle}>
          Sign out or leave
        </h2>
        <div className={`${ui.card} ${ui.cardPad} ${styles.leave}`}>
          <p className={ui.muted}>Signing out only affects this browser. Alerts keep coming to your devices.</p>
          <SignOutButton />
          <hr className={styles.rule} />
          <DeleteData />
        </div>
      </section>
    </>
  );
}
