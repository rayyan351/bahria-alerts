import { schema } from "@bahria-alerts/db";
import { and, desc, eq, gt, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { courses, enrollments, events, itemStatus } = schema;

const DAY = 24 * 60 * 60 * 1000;
/** The alerts page goes back this far. */
export const HISTORY_MS = 30 * DAY;
export const PAGE_SIZE = 30;

export interface Alert {
  id: string;
  kind: string;
  course: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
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
    .select({ id: events.id, kind: events.kind, course: courses.title, createdAt: events.createdAt, payload: events.payload })
    .from(events)
    .leftJoin(courses, eq(courses.id, events.courseId))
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
    alerts: page.map((r) => ({ id: r.id, kind: r.kind, course: r.course, createdAt: r.createdAt.toISOString(), payload: r.payload })),
    next: rows.length > PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}
