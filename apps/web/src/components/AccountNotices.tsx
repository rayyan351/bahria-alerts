import Link from "next/link";
import type { AccountStatus } from "../server/account";
import styles from "./AccountNotices.module.css";
import ui from "./ui.module.css";

/** Problems with the student's own checks, at the top of the screens that depend on them. */
export function AccountNotices({ status, what }: { status: AccountStatus; what: string }) {
  return (
    <>
      {status.status !== "active" && (
        <div className={`${ui.notice} ${styles.problem}`} role="status">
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
        <div className={`${ui.notice} ${styles.problem}`} role="status">
          <p>
            <strong>Teacher surveys are blocking your LMS.</strong> Fill them on the CMS and your own checks pick up again by themselves. Class alerts keep coming.
          </p>
        </div>
      )}
    </>
  );
}
