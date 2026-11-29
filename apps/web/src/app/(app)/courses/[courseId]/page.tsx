import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getAttendance } from "../../../../server/attendance";
import { getCourse, type CourseDetail } from "../../../../server/courses";
import { getDeps } from "../../../../server/deps";
import { HttpError } from "../../../../server/http";
import { pageSession } from "../../../../server/page-session";
import { CourseView } from "./CourseView";

export const metadata: Metadata = { title: "Course" };
export const dynamic = "force-dynamic";

const key = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();

export default async function CoursePage({ params }: { params: Promise<{ courseId: string }> }) {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const { courseId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(courseId)) notFound();

  const deps = getDeps();
  let course: CourseDetail;
  try {
    course = await getCourse(deps, session.userId, courseId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  }
  // The course's own attendance, matched by title (the LMS and CMS use the same course titles).
  const attendance = (await getAttendance(deps, session.userId)).courses.find((c) => key(c.title) === key(course.title)) ?? null;
  return <CourseView course={course} attendance={attendance} now={deps.now().getTime()} />;
}
