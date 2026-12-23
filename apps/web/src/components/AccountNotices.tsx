import Link from "next/link";
import type { AccountStatus } from "../server/account";
import ui from "./ui.module.css";

/** Problems with the student's own checks, at the top of the screens that depend on them. */
export function AccountNotices({ status, what }: { status: AccountStatus; what: string }) {
  return (
    <>
      {status.status !== "active" && (
        <div className={`${ui.banner} ${ui.bannerBad}`} role="status">
          <p>
            <strong>{status.status === "wrong_password" ? "The CMS rejected your saved password." : "Please sign in again."}</strong> {what} paused until you do.
            Class alerts keep coming.
          </p>
          <Link href="/signin" className={`${ui.btn} ${ui.primary} ${ui.small}`}>
            Sign in again
          </Link>
        </div>
      )}
      {status.surveyLocked && (
        <div className={ui.banner} role="status">
          <p>
            <strong>Teacher surveys are blocking your LMS.</strong> Fill them on the CMS, or let Bahria Alerts fill them with answers you choose.
          </p>
          <Link href="/surveys" className={`${ui.btn} ${ui.primary} ${ui.small}`}>
            Teacher surveys
          </Link>
        </div>
      )}
    </>
  );
}
