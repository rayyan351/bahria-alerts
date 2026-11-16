import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { getAccountStatus } from "../../../server/account";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { getToday } from "../../../server/today";
import { TodayView } from "./TodayView";

export const metadata: Metadata = { title: "Today" };
export const dynamic = "force-dynamic";

export default async function TodayPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const [status, today] = await Promise.all([getAccountStatus(deps, session.userId), getToday(deps, session.userId)]);

  return (
    <>
      <AccountNotices status={status} what="Attendance updates are" />
      <TodayView data={today} />
    </>
  );
}
