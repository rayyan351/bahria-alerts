import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountNotices } from "../../../components/AccountNotices";
import { getAccountStatus } from "../../../server/account";
import { getAttendance } from "../../../server/attendance";
import { getCourse, getCourses } from "../../../server/courses";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { getToday } from "../../../server/today";
import { TodayView, type DueItem } from "./TodayView";

export const metadata: Metadata = { title: "Today" };
export const dynamic = "force-dynamic";

export default async function TodayPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const [status, today, attendance, courses] = await Promise.all([
    getAccountStatus(deps, session.userId),
    getToday(deps, session.userId),
    getAttendance(deps, session.userId),
    getCourses(deps, session.userId),
  ]);

  // Due soon: open assignments not yet submitted, from the courses that have any.
  const now = deps.now().getTime();
  const withOpen = await Promise.all(courses.filter((c) => c.openAssignments > 0).map((c) => getCourse(deps, session.userId, c.id)));
  const due: DueItem[] = withOpen
    .flatMap((c) =>
      c.assignments
        .filter((a) => a.deadline && Date.parse(a.deadline) > now && a.submitted !== true)
        .map((a) => ({ courseId: c.id, course: c.title, title: a.title, deadline: a.deadline! })),
    )
    .sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline))
    .slice(0, 4);

  return (
    <>
      <AccountNotices status={status} what="Attendance updates are" />
      <TodayView data={today} attendance={attendance.courses} due={due} enrollment={status.enrollment} />
    </>
  );
}
