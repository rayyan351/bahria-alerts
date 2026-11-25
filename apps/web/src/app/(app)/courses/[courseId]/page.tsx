import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCourse, type CourseDetail } from "../../../../server/courses";
import { getDeps } from "../../../../server/deps";
import { HttpError } from "../../../../server/http";
import { pageSession } from "../../../../server/page-session";
import { CourseView } from "./CourseView";

export const metadata: Metadata = { title: "Course" };
export const dynamic = "force-dynamic";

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
  return <CourseView course={course} now={deps.now().getTime()} />;
}
