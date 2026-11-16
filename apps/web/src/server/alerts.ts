import { lmsButtonLabel, lmsPageFor } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { CMS_LOGIN_URL, lmsCourseUrl } from "@bahria-alerts/portal-client";
import { and, desc, eq, gt, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { courses, enrollments, events, items, itemStatus } = schema;

const DAY = 24 * 60 * 60 * 1000;
/** The alerts page goes back this far. */
export const HISTORY_MS = 30 * DAY;
export const PAGE_SIZE = 30;

/** The one thing to do about an alert. `external` links open the LMS or CMS in a new tab. */
export interface AlertAction {
  label: string;
  href: string;
  external: boolean;
  /** The main thing to do now (an assignment still to submit, a paused account), drawn as a solid button. */
  primary: boolean;
}

export interface Alert {
  id: string;
  kind: string;
  course: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
  action: AlertAction | null;
  /** True when the CMS showed this student had submitted the assignment. Only ever their own. */
  submitted: boolean;
}

interface AlertRow {
  kind: string;
  payload: Record<string, unknown>;
  semesterEncodedId: string | null;
  courseEncodedId: string | null;
  itemType: string | null;
  deadlineAt: Date | null;
  submitted: boolean | null;
}

/** Picks the button for an alert. Exported for tests. */
export function alertAction(r: AlertRow, now: Date): AlertAction | null {
  if (r.kind === "account_paused") return { label: "Sign in again", href: "/signin", external: false, primary: true };
  if (r.kind === "survey_lock") return { label: "Open the CMS", href: CMS_LOGIN_URL, external: true, primary: true };
  if (r.kind === "attendance_marked") return { label: "See your attendance", href: "/attendance", external: false, primary: false };

  const itemType = r.itemType ?? (typeof r.payload.itemType === "string" ? r.payload.itemType : null);
  const page = lmsPageFor(r.kind, itemType);
  if (!page || !r.semesterEncodedId || !r.courseEncodedId) return null;
  const deadline = r.deadlineAt ?? (typeof r.payload.deadline === "string" ? new Date(r.payload.deadline) : null);
  const label = lmsButtonLabel(page, { kind: r.kind, submitted: r.submitted === true, deadline, now });
  return { label, href: lmsCourseUrl(page, r.semesterEncodedId, r.courseEncodedId), external: true, primary: label === "Submit on LMS" };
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
  const now = deps.now();
  const since = new Date(now.getTime() - HISTORY_MS);
  const before = cursor ? decodeCursor(cursor) : null;

  const myCourses = deps.db.select({ id: enrollments.courseId }).from(enrollments).where(and(eq(enrollments.userId, userId), eq(enrollments.muted, false)));
  const submittedByMe = deps.db.select({ id: itemStatus.itemId }).from(itemStatus).where(and(eq(itemStatus.userId, userId), eq(itemStatus.submitted, true)));

  const rows = await deps.db
    .select({
      id: events.id, kind: events.kind, course: courses.title, createdAt: events.createdAt, payload: events.payload,
      semesterEncodedId: courses.semesterEncodedId, courseEncodedId: courses.encodedId,
      itemType: items.type, deadlineAt: items.deadlineAt, submitted: itemStatus.submitted,
    })
    .from(events)
    .leftJoin(courses, eq(courses.id, events.courseId))
    .leftJoin(items, eq(items.id, events.itemId))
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
      action: alertAction(r, now), submitted: r.submitted === true,
    })),
    next: rows.length > PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}
