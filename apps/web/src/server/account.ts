import { schema } from "@bahria-alerts/db";
import { and, asc, eq } from "drizzle-orm";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";
import { listWidgetKeys } from "./widget.js";

const { courses, enrollments, portalAccounts, pushSubscriptions, sessions, users } = schema;

export interface AccountStatus {
  enrollment: string;
  /** active | wrong_password | needs_signin (the last two: sign in again to resume). */
  status: string;
  /** Last time all their own pages were read. Null until the first check after signing up. */
  lastCheckedAt: string | null;
  nextCheckAt: string;
  surveyLocked: boolean;
  courses: { id: string; title: string; muted: boolean }[];
  devices: { id: string; label: string | null; addedAt: string; lastDeliveredAt: string | null }[];
  /** Android home-screen widgets connected to this account (the app has fetched with the key at least once). */
  widgets: { id: string; addedAt: string; lastUsedAt: string }[];
  sessions: number;
  isOwner: boolean;
  pushAvailable: boolean;
}

/** What the status page shows. Never includes the sealed password. */
export async function getAccountStatus(deps: WebDeps, userId: string): Promise<AccountStatus> {
  const [row] = await deps.db
    .select({
      enrollment: portalAccounts.enrollment, status: portalAccounts.status, lastCheckedAt: portalAccounts.lastCheckedAt,
      nextCheckAt: portalAccounts.nextCheckAt, surveyLockedAt: portalAccounts.surveyLockedAt, isOwner: users.isOwner,
    })
    .from(portalAccounts)
    .innerJoin(users, eq(users.id, portalAccounts.userId))
    .where(eq(portalAccounts.userId, userId));
  if (!row) throw new HttpError(404, "NO_ACCOUNT", "This account no longer exists. Please sign in again.");

  const myCourses = await deps.db
    .select({ id: courses.id, title: courses.title, muted: enrollments.muted })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(eq(enrollments.userId, userId))
    .orderBy(asc(courses.title));
  const devices = await deps.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).orderBy(asc(pushSubscriptions.createdAt));
  const mySessions = await deps.db.select({ hash: sessions.tokenHash }).from(sessions).where(eq(sessions.userId, userId));

  return {
    enrollment: row.enrollment,
    status: row.status,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: row.nextCheckAt.toISOString(),
    surveyLocked: row.surveyLockedAt !== null,
    courses: myCourses,
    devices: devices.map((d) => ({ id: d.id, label: d.deviceLabel, addedAt: d.createdAt.toISOString(), lastDeliveredAt: d.lastSuccessAt?.toISOString() ?? null })),
    widgets: await listWidgetKeys(deps, userId),
    sessions: mySessions.length,
    isOwner: row.isOwner,
    pushAvailable: Boolean(deps.vapidPublicKey),
  };
}

export async function setCourseMuted(deps: WebDeps, userId: string, courseId: string, muted: boolean): Promise<void> {
  const updated = await deps.db
    .update(enrollments)
    .set({ muted })
    .where(and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId)))
    .returning({ courseId: enrollments.courseId });
  if (updated.length === 0) throw new HttpError(404, "NOT_ENROLLED", "You're not enrolled in that course.");
}

/**
 * Deletes the person and, through ON DELETE CASCADE, everything about them: sealed password,
 * sessions, devices, enrollments, submission state, attendance, results, personal alerts, deliveries.
 * Class-wide data (courses, assignments) isn't theirs and stays.
 */
export async function deleteMyData(deps: WebDeps, userId: string): Promise<void> {
  await deps.db.delete(users).where(eq(users.id, userId));
}
