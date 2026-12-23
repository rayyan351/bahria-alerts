import { schema } from "@bahria-alerts/db";
import { CMS_LOGIN_URL } from "@bahria-alerts/portal-client";
import { and, desc, eq, gt, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { courses, enrollments, events, itemStatus } = schema;

const DAY = 24 * 60 * 60 * 1000;
/** The alerts page goes back this far. */
export const HISTORY_MS = 30 * DAY;
export const PAGE_SIZE = 30;

/** The one thing to do about an alert, when the app has a next step. `external` links open the CMS in a new tab. */
export interface AlertAction {
  label: string;
  href: string;
  external: boolean;
  /** The main thing to do now (a paused account, surveys blocking the LMS), drawn as a solid button. */
  primary: boolean;
}

export interface Alert {
  id: string;
  kind: string;
  course: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
  action: AlertAction | null;
  /** True when the LMS showed this student had submitted the assignment. Only ever their own. */
  submitted: boolean;
}

/** Picks the button for an alert. Exported for tests. */
export function alertAction(kind: string): AlertAction | null {
  if (kind === "account_paused") return { label: "Sign in again", href: "/signin", external: false, primary: true };
  if (kind === "survey_lock" || kind === "survey_needs_you") return { label: "Teacher surveys", href: "/surveys", external: false, primary: true };
  if (kind === "surveys_filled") return { label: "See what was sent", href: "/surveys", external: false, primary: false };
  if (kind === "community_hours") return { label: "See your hours", href: "/exams#community", external: false, primary: false };
  if (kind === "attendance_marked") return { label: "See your attendance", href: "/attendance", external: false, primary: false };
  if (kind === "seating_plan") return { label: "See your seating plan", href: "/exams#seating", external: false, primary: true };
  if (kind === "gpa_posted" || kind === "result_posted") return { label: "See your results", href: "/exams", external: false, primary: false };
  return null;
}

const encodeCursor = (a: { createdAt: Date; id: string }) => Buffer.from(`${a.createdAt.toISOString()}|${a.id}`).toString("base64url");

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(iso ?? "");
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "BAD_CURSOR", "That page link is broken.");
  return { createdAt, id };
}

/**
 * What one person has been told (or would have been, without a device): their personal alerts,
 * class alerts for the courses they take and haven't muted, and notices for everyone. Newest first.
 * Reminders for things they had already submitted are left out, as they were for notifications.
 */
export async function listAlerts(deps: WebDeps, userId: string, cursor?: string | null): Promise<{ alerts: Alert[]; next: string | null }> {
  const since = new Date(deps.now().getTime() - HISTORY_MS);
  const before = cursor ? decodeCursor(cursor) : null;

  const myCourses = deps.db.select({ id: enrollments.courseId }).from(enrollments).where(and(eq(enrollments.userId, userId), eq(enrollments.muted, false)));
  const submittedByMe = deps.db.select({ id: itemStatus.itemId }).from(itemStatus).where(and(eq(itemStatus.userId, userId), eq(itemStatus.submitted, true)));

  const rows = await deps.db
    .select({ id: events.id, kind: events.kind, course: courses.title, createdAt: events.createdAt, payload: events.payload, submitted: itemStatus.submitted })
    .from(events)
    .leftJoin(courses, eq(courses.id, events.courseId))
    .leftJoin(itemStatus, and(eq(itemStatus.itemId, events.itemId), eq(itemStatus.userId, userId)))
    .where(
      and(
        gt(events.createdAt, since),
        or(
          and(eq(events.audience, "personal"), eq(events.userId, userId)),
          and(eq(events.audience, "class"), isNull(events.courseId)),
          and(eq(events.audience, "class"), inArray(events.courseId, myCourses)),
        ),
        sql`not (${like(events.kind, "reminder_%")} and ${events.itemId} is not null and ${inArray(events.itemId, submittedByMe)})`,
        before ? or(lt(events.createdAt, before.createdAt), and(eq(events.createdAt, before.createdAt), lt(events.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(events.createdAt), desc(events.id))
    .limit(PAGE_SIZE + 1);

  const page = rows.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  return {
    alerts: page.map((r) => ({
      id: r.id, kind: r.kind, course: r.course, createdAt: r.createdAt.toISOString(), payload: r.payload,
      action: alertAction(r.kind), submitted: r.submitted === true,
    })),
    next: rows.length > PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}
