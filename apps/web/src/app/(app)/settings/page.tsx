import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import ui from "../../../components/ui.module.css";
import { ago } from "../../../lib/time";
import { getAccountStatus } from "../../../server/account";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { CourseList, DeleteData, DeviceList, SignOutButton } from "./SettingsParts";
import styles from "./settings.module.css";
import { WidgetConnect } from "./WidgetConnect";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  active: "Connected",
  wrong_password: "Paused: the CMS rejected your saved password",
  needs_signin: "Paused: please sign in again",
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const status = await getAccountStatus(deps, session.userId);
  const now = deps.now();
  const ok = status.status === "active";
  const needsApp = (await searchParams).widget === "get-app";

  return (
    <>
      <h1 className={styles.title}>Settings</h1>

      <section className={styles.section} aria-labelledby="account">
        <h2 id="account" className={styles.h2}>
          Your CMS account
        </h2>
        <dl className={styles.facts}>
          <div>
            <dt>Enrollment</dt>
            <dd className="hand">{status.enrollment}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd className={ok ? styles.ok : styles.bad}>{STATUS[status.status] ?? status.status}</dd>
          </div>
          <div>
            <dt>Last checked</dt>
            <dd>{status.lastCheckedAt ? ago(new Date(status.lastCheckedAt), now) : "Not yet"}</dd>
          </div>
        </dl>
        <p className={styles.after}>
          Changed your CMS password?{" "}
          <Link href="/signin" className={ui.link}>
            Sign in again with the new one
          </Link>
        </p>
      </section>

      <section className={styles.section} aria-labelledby="courses">
        <h2 id="courses" className={styles.h2}>
          Courses
        </h2>
        <p className={styles.intro}>Found from your own LMS. Mute a course to stop its class alerts; your attendance and results still come.</p>
        <CourseList courses={status.courses} />
      </section>

      <section className={styles.section} aria-labelledby="devices">
        <h2 id="devices" className={styles.h2}>
          Devices that get alerts
        </h2>
        <DeviceList devices={status.devices} pushAvailable={status.pushAvailable} />
      </section>

      <section className={styles.section} aria-labelledby="widget-title" id="widget">
        <h2 id="widget-title" className={styles.h2}>
          Home screen widget (Android)
        </h2>
        <WidgetConnect widgets={status.widgets} needsApp={needsApp} />
      </section>

      <section className={styles.section} aria-labelledby="leave">
        <h2 id="leave" className={styles.h2}>
          Sign out or leave
        </h2>
        <p className={styles.intro}>Signing out only affects this browser: alerts keep coming to your devices.</p>
        <div className={styles.row}>
          <SignOutButton />
        </div>
        <div className={styles.danger}>
          <DeleteData />
        </div>
      </section>
    </>
  );
}
