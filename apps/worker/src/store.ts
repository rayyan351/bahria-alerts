import type { AccountStatus, Audience, DiffResult, EventKind, ItemType, ObservedItem, PlanAccount, StoredItem } from "@bahria-alerts/core";
import { CRUNCH_WINDOW_MS } from "@bahria-alerts/core";
import { schema, type Db, type Tx } from "@bahria-alerts/db";
import { and, eq, gt, inArray, isNotNull, isNull, lte, notInArray, sql } from "drizzle-orm";

const { appState, courseChecks, courses, deliveries, enrollments, events, items, itemStatus, portalAccounts, pushSubscriptions, timetableClasses, users } = schema;

type Conn = Db | Tx;
export type Course = typeof courses.$inferSelect;
export type User = typeof users.$inferSelect;

/** Everything the cycle needs about one account. The sealed password stays sealed until sign-in. */
export interface Account extends PlanAccount {
  enrollment: string;
  campusId: string;
  sealedPassword: string | null;
  loginFailures: number;
  surveyLockedAt: Date | null;
}

import { normaliseEnrollment } from "@bahria-alerts/core";
export { normaliseEnrollment };

// ---------- state ----------

export async function getState<T>(db: Conn, key: string): Promise<T | null> {
  const [row] = await db.select().from(appState).where(eq(appState.key, key));
  return row ? (row.value as T) : null;
}

export async function setState(db: Conn, key: string, value: unknown, now: Date): Promise<void> {
  await db
    .insert(appState)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appState.key, set: { value, updatedAt: now } });
}

// ---------- users and accounts ----------

export interface OwnerSettings {
  email: string;
  name?: string | undefined;
  enrollment: string;
  campusId?: string | undefined;
}

/**
 * Makes sure the owner exists, is the only owner, and has a portal account for the enrollment in env.
 * The owner's password comes from env, so their account row holds no sealed password unless they
 * also signed in through the web app.
 */
export async function ensureOwner(db: Conn, o: OwnerSettings, now: Date): Promise<User> {
  const email = o.email.trim().toLowerCase();
  const enrollment = normaliseEnrollment(o.enrollment);

  // If the owner already signed up through the web app, that user becomes the owner.
  const [byEnrollment] = await db.select({ userId: portalAccounts.userId }).from(portalAccounts).where(eq(portalAccounts.enrollment, enrollment));
  let owner: User;
  if (byEnrollment) {
    const [row] = await db.update(users).set({ isOwner: true, active: true, email: sql`coalesce(${users.email}, ${email})` }).where(eq(users.id, byEnrollment.userId)).returning();
    owner = row!;
  } else {
    const [row] = await db
      .insert(users)
      .values({ email, name: o.name ?? null, isOwner: true })
      .onConflictDoUpdate({ target: users.email, set: { isOwner: true, active: true } })
      .returning();
    owner = row!;
  }
  await db.update(users).set({ isOwner: false }).where(and(eq(users.isOwner, true), sql`${users.id} <> ${owner.id}`));
  await db
    .insert(portalAccounts)
    .values({ userId: owner.id, enrollment, campusId: o.campusId ?? "2", nextCheckAt: now })
    .onConflictDoUpdate({ target: portalAccounts.userId, set: { enrollment, campusId: o.campusId ?? "2" } });
  return owner;
}

/** Every active user's account, with what the planner needs. */
export async function loadAccounts(db: Conn, now: Date): Promise<Account[]> {
  const rows = await db
    .select({
      userId: portalAccounts.userId, isOwner: users.isOwner, enrollment: portalAccounts.enrollment, campusId: portalAccounts.campusId,
      sealedPassword: portalAccounts.sealedPassword, status: portalAccounts.status, loginFailures: portalAccounts.loginFailures,
      surveyLockedAt: portalAccounts.surveyLockedAt, nextCheckAt: portalAccounts.nextCheckAt, lastCheckedAt: portalAccounts.lastCheckedAt,
      lastSignInAt: portalAccounts.lastSignInAt,
    })
    .from(portalAccounts)
    .innerJoin(users, eq(users.id, portalAccounts.userId))
    .where(eq(users.active, true));

  const enrolled = await db.select({ userId: enrollments.userId, courseId: enrollments.courseId }).from(enrollments);
  const coursesOf = new Map<string, string[]>();
  for (const e of enrolled) coursesOf.set(e.userId, [...(coursesOf.get(e.userId) ?? []), e.courseId]);

  // Courses with an open assignment due soon: their students are checked every cycle.
  const soon = await db
    .selectDistinct({ courseId: items.courseId })
    .from(items)
    .where(and(eq(items.type, "assignment"), isNull(items.removedAt), gt(items.deadlineAt, now), lte(items.deadlineAt, new Date(now.getTime() + CRUNCH_WINDOW_MS))));
  const crunchCourses = new Set(soon.map((s) => s.courseId));

  return rows.map((r) => {
    const courseIds = coursesOf.get(r.userId) ?? [];
    return { ...r, status: r.status as AccountStatus, surveyLocked: r.surveyLockedAt !== null, courseIds, crunch: courseIds.some((c) => crunchCourses.has(c)) };
  });
}

export async function updateAccount(db: Conn, userId: string, set: Partial<typeof portalAccounts.$inferInsert>, now: Date): Promise<void> {
  await db.update(portalAccounts).set({ ...set, updatedAt: now }).where(eq(portalAccounts.userId, userId));
}

// ---------- courses and enrollments ----------

export async function upsertCourse(
  db: Conn,
  c: { semesterCode: string; semesterEncodedId: string; offeredCourseId: string; encodedId: string; title: string },
): Promise<Course> {
  const [row] = await db
    .insert(courses)
    .values(c)
    .onConflictDoUpdate({
      target: [courses.semesterCode, courses.offeredCourseId],
      set: { title: c.title, encodedId: c.encodedId, semesterEncodedId: c.semesterEncodedId },
    })
    .returning();
  return row!;
}

const titleKey = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The class-section id (offered course id) of each of a student's courses, by title. Since 17 Nov
 * 2026 the LMS no longer shows it, so it comes from their CMS timetable (same ids, same titles,
 * checked live), else from the courses they were already enrolled in this semester.
 * A title that maps to two different ids is left out: better no alerts than another section's.
 */
export async function sectionIdsByTitle(db: Conn, userId: string, semesterCode: string): Promise<(title: string) => string | null> {
  const found = new Map<string, Set<string>>();
  const add = (title: string, id: string) => found.set(titleKey(title), new Set([...(found.get(titleKey(title)) ?? []), id]));
  const slots = await db.select({ title: timetableClasses.courseTitle, id: timetableClasses.offeredCourseId }).from(timetableClasses).where(eq(timetableClasses.userId, userId));
  for (const s of slots) add(s.title, s.id);
  const fromTimetable = new Set(found.keys());
  const enrolled = await db
    .select({ title: courses.title, id: courses.offeredCourseId })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(and(eq(enrollments.userId, userId), eq(courses.semesterCode, semesterCode)));
  for (const e of enrolled) if (!fromTimetable.has(titleKey(e.title))) add(e.title, e.id);
  return (title) => {
    const ids = found.get(titleKey(title));
    return ids && ids.size === 1 ? [...ids][0]! : null;
  };
}

/** Makes the student's enrollments exactly the courses their LMS lists now. Keeps their mute choices. */
export async function saveEnrollments(db: Conn, userId: string, courseIds: string[], now: Date): Promise<void> {
  if (courseIds.length > 0) {
    await db
      .insert(enrollments)
      .values(courseIds.map((courseId) => ({ userId, courseId, lastSeenAt: now })))
      .onConflictDoUpdate({ target: [enrollments.userId, enrollments.courseId], set: { lastSeenAt: now } });
  }
  await db.delete(enrollments).where(and(eq(enrollments.userId, userId), courseIds.length > 0 ? notInArray(enrollments.courseId, courseIds) : sql`true`));
}

export async function getLastCheck(db: Conn, courseId: string, type: ItemType): Promise<Date | null> {
  const [row] = await db.select().from(courseChecks).where(and(eq(courseChecks.courseId, courseId), eq(courseChecks.type, type)));
  return row?.lastSuccessAt ?? null;
}

/** Courses (of these) that have an open assignment due within `windowMs`. */
export async function coursesWithDeadlineWithin(db: Conn, courseIds: string[], now: Date, windowMs: number): Promise<Set<string>> {
  if (courseIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ courseId: items.courseId })
    .from(items)
    .where(and(inArray(items.courseId, courseIds), eq(items.type, "assignment"), isNull(items.removedAt), gt(items.deadlineAt, now), lte(items.deadlineAt, new Date(now.getTime() + windowMs))));
  return new Set(rows.map((r) => r.courseId));
}

// ---------- events and deliveries ----------

interface NewEvent {
  kind: EventKind;
  audience: Audience;
  /** Required for personal events. */
  userId?: string | null;
  courseId?: string | null;
  itemId?: string | null;
  payload: Record<string, unknown>;
  dedupeKey?: string | null;
  /** When it happened, by the checker's clock. Defaults to the database's. */
  createdAt?: Date;
}

/** Who gets an event: the student for personal ones; everyone taking the course (and not muting it) for class ones. */
async function recipientsOf(tx: Conn, e: NewEvent): Promise<string[]> {
  if (e.audience === "personal") {
    if (!e.userId) throw new Error("A personal event needs a userId");
    const rows = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, e.userId), eq(users.active, true)));
    return rows.map((r) => r.id);
  }
  if (!e.courseId) {
    const rows = await tx.select({ id: users.id }).from(users).where(eq(users.active, true));
    return rows.map((r) => r.id);
  }
  const rows = await tx
    .select({ id: users.id })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(and(eq(enrollments.courseId, e.courseId), eq(enrollments.muted, false), eq(users.active, true)));
  return rows.map((r) => r.id);
}

/**
 * Stores an event and one pending delivery per person and channel (email if they gave an address,
 * push if they have a device subscribed). Returns false if an event with the same dedupe key already
 * exists (nothing is written then). People with no channel still see the event in the web app.
 */
export async function recordEvent(tx: Conn, e: NewEvent, opts: { skipUserIds?: string[] } = {}): Promise<boolean> {
  const [row] = await tx
    .insert(events)
    .values({
      kind: e.kind, audience: e.audience, userId: e.audience === "personal" ? (e.userId ?? null) : null,
      courseId: e.courseId ?? null, itemId: e.itemId ?? null, payload: pgSafe(e.payload), dedupeKey: e.dedupeKey ?? null,
      ...(e.createdAt ? { createdAt: e.createdAt } : {}),
    })
    .onConflictDoNothing({ target: events.dedupeKey })
    .returning({ id: events.id });
  if (!row) return false;

  const skip = new Set(opts.skipUserIds ?? []);
  const ids = (await recipientsOf(tx, e)).filter((id) => !skip.has(id));
  if (ids.length === 0) return true;

  const withEmail = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), isNotNull(users.email)));
  const withPush = await tx.selectDistinct({ id: pushSubscriptions.userId }).from(pushSubscriptions).where(inArray(pushSubscriptions.userId, ids));
  const rows = [
    ...withEmail.map((u) => ({ eventId: row.id, userId: u.id, channel: "email" })),
    ...withPush.map((u) => ({ eventId: row.id, userId: u.id, channel: "push" })),
  ];
  if (rows.length > 0) await tx.insert(deliveries).values(rows).onConflictDoNothing();
  return true;
}

// ---------- items ----------

/**
 * Postgres refuses U+0000 in text and jsonb, and one such character fails the whole check. The parsers
 * already drop control characters; this is the last line of defence for anything portal-derived.
 */
const NUL = / /g;
export function pgSafe<T>(value: T): T {
  if (typeof value === "string") return value.replace(NUL, "") as T;
  if (Array.isArray(value)) return value.map(pgSafe) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [pgSafe(k), pgSafe(v)])) as T;
  }
  return value;
}
const safeItem = (item: ObservedItem): ObservedItem => ({
  ...item, key: pgSafe(item.key), title: pgSafe(item.title), matchHint: pgSafe(item.matchHint), data: pgSafe(item.data),
});

export async function loadStoredItems(tx: Conn, courseId: string, type: ItemType): Promise<StoredItem[]> {
  const rows = await tx.select().from(items).where(and(eq(items.courseId, courseId), eq(items.type, type)));
  return rows.map((r) => ({
    id: r.id, type: r.type as ItemType, key: r.key, title: r.title, matchHint: r.matchHint,
    deadlineAt: r.deadlineAt, data: r.data, missingCount: r.missingCount, removedAt: r.removedAt,
  }));
}

/** Applies a diff and records its events. Call inside a transaction so it is all-or-nothing. */
export async function applyDiff(tx: Conn, course: Course, type: ItemType, stored: StoredItem[], diff: DiffResult, now: Date): Promise<void> {
  const idByKey = new Map(stored.map((s) => [s.key, s.id]));

  // Misses first, so a key freed by a removed row can never collide with an update below.
  for (const miss of diff.misses) {
    await tx.update(items).set({ missingCount: miss.missingCount, removedAt: miss.removed ? now : null }).where(eq(items.id, miss.id));
  }

  for (const { id, item: observed } of diff.updates) {
    const item = safeItem(observed);
    await tx
      .update(items)
      .set({ key: item.key, title: item.title, matchHint: item.matchHint, deadlineAt: item.deadlineAt, data: item.data, lastSeenAt: now, missingCount: 0, removedAt: null })
      .where(eq(items.id, id));
    idByKey.set(item.key, id);
  }

  if (diff.inserts.length > 0) {
    const inserted = await tx
      .insert(items)
      .values(
        diff.inserts.map(safeItem).map((item) => ({
          courseId: course.id, type, key: item.key, title: item.title, matchHint: item.matchHint, deadlineAt: item.deadlineAt,
          data: item.data, firstSeenAt: now, lastSeenAt: now,
        })),
      )
      .returning({ id: items.id, key: items.key });
    for (const row of inserted) idByKey.set(row.key, row.id);
  }

  for (const event of diff.events) {
    await recordEvent(tx, {
      kind: event.kind,
      audience: "class",
      courseId: course.id,
      itemId: idByKey.get(event.itemKey) ?? null,
      payload: { ...event.payload, courseTitle: course.title },
    });
  }

  await tx
    .insert(courseChecks)
    .values({ courseId: course.id, type, lastSuccessAt: now })
    .onConflictDoUpdate({ target: [courseChecks.courseId, courseChecks.type], set: { lastSuccessAt: now } });
}

/**
 * Saves whether one student submitted each assignment, as their own LMS page shows it.
 * Rows that don't match a stored item (not yet seen by the carrier) are skipped.
 */
export async function saveItemStatus(db: Conn, userId: string, courseId: string, observed: ObservedItem[], now: Date): Promise<void> {
  const known = await db.select({ id: items.id, key: items.key }).from(items).where(and(eq(items.courseId, courseId), eq(items.type, "assignment")));
  const idByKey = new Map(known.map((k) => [k.key, k.id]));
  const rows = observed
    .filter((o) => o.type === "assignment" && o.viewerSubmitted !== null && idByKey.has(o.key))
    .map((o) => ({ userId, itemId: idByKey.get(o.key)!, submitted: o.viewerSubmitted!, checkedAt: now }));
  if (rows.length === 0) return;
  await db
    .insert(itemStatus)
    .values(rows)
    .onConflictDoUpdate({ target: [itemStatus.userId, itemStatus.itemId], set: { submitted: sql`excluded.submitted`, checkedAt: now } });
}

/** Students who have submitted this item, so reminders skip them. */
export async function submittedBy(db: Conn, itemId: string): Promise<string[]> {
  const rows = await db.select({ userId: itemStatus.userId }).from(itemStatus).where(and(eq(itemStatus.itemId, itemId), eq(itemStatus.submitted, true)));
  return rows.map((r) => r.userId);
}

/** Open assignments whose deadline falls inside the reminder window. */
export async function loadReminderCandidates(db: Conn, now: Date, windowMs: number) {
  return db
    .select({ id: items.id, title: items.title, deadlineAt: items.deadlineAt, firstSeenAt: items.firstSeenAt, courseId: items.courseId, courseTitle: courses.title })
    .from(items)
    .innerJoin(courses, eq(items.courseId, courses.id))
    .where(and(eq(items.type, "assignment"), isNull(items.removedAt), gt(items.deadlineAt, now), lte(items.deadlineAt, new Date(now.getTime() + windowMs))));
}
