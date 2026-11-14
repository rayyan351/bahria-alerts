import type { Audience, DiffResult, EventKind, ItemType, StoredItem } from "@bahria-alerts/core";
import { schema, type Db, type Tx } from "@bahria-alerts/db";
import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";

const { appState, courseChecks, courses, deliveries, events, items, users } = schema;

type Conn = Db | Tx;
export type Course = typeof courses.$inferSelect;
export type User = typeof users.$inferSelect;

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

// ---------- users ----------

/** Makes sure the owner exists and is the only owner. */
export async function ensureOwner(db: Conn, email: string, name: string | undefined): Promise<User> {
  const normalised = email.trim().toLowerCase();
  await db.update(users).set({ isOwner: false }).where(and(eq(users.isOwner, true), sql`${users.email} <> ${normalised}`));
  const [row] = await db
    .insert(users)
    .values({ email: normalised, name: name ?? null, isOwner: true })
    .onConflictDoUpdate({ target: users.email, set: { isOwner: true, active: true } })
    .returning();
  return row!;
}

// ---------- courses ----------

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

export async function getLastCheck(db: Conn, courseId: string, type: ItemType): Promise<Date | null> {
  const [row] = await db.select().from(courseChecks).where(and(eq(courseChecks.courseId, courseId), eq(courseChecks.type, type)));
  return row?.lastSuccessAt ?? null;
}

// ---------- events and deliveries ----------

interface NewEvent {
  kind: EventKind;
  audience: Audience;
  courseId?: string | null;
  itemId?: string | null;
  payload: Record<string, unknown>;
  dedupeKey?: string | null;
}

/**
 * Stores an event and one pending delivery per person who should get it.
 * Returns false if an event with the same dedupe key already exists (nothing is written then).
 */
export async function recordEvent(tx: Conn, e: NewEvent, opts: { skipUserIds?: string[] } = {}): Promise<boolean> {
  const [row] = await tx
    .insert(events)
    .values({ kind: e.kind, audience: e.audience, courseId: e.courseId ?? null, itemId: e.itemId ?? null, payload: e.payload, dedupeKey: e.dedupeKey ?? null })
    .onConflictDoNothing({ target: events.dedupeKey })
    .returning({ id: events.id });
  if (!row) return false;

  const recipients = await tx
    .select({ id: users.id })
    .from(users)
    .where(e.audience === "owner" ? and(eq(users.active, true), eq(users.isOwner, true)) : eq(users.active, true));
  const skip = new Set(opts.skipUserIds ?? []);
  const rows = recipients.filter((u) => !skip.has(u.id)).map((u) => ({ eventId: row.id, userId: u.id, channel: "email" }));
  if (rows.length > 0) await tx.insert(deliveries).values(rows).onConflictDoNothing();
  return true;
}

// ---------- items ----------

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

  for (const { id, item } of diff.updates) {
    await tx
      .update(items)
      .set({
        key: item.key, title: item.title, matchHint: item.matchHint, deadlineAt: item.deadlineAt, data: item.data,
        ownerSubmitted: item.ownerSubmitted, lastSeenAt: now, missingCount: 0, removedAt: null,
      })
      .where(eq(items.id, id));
    idByKey.set(item.key, id);
  }

  if (diff.inserts.length > 0) {
    const inserted = await tx
      .insert(items)
      .values(
        diff.inserts.map((item) => ({
          courseId: course.id, type, key: item.key, title: item.title, matchHint: item.matchHint, deadlineAt: item.deadlineAt,
          data: item.data, ownerSubmitted: item.ownerSubmitted, firstSeenAt: now, lastSeenAt: now,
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

/** Open assignments whose deadline falls inside the reminder window. */
export async function loadReminderCandidates(db: Conn, now: Date, windowMs: number) {
  return db
    .select({ id: items.id, title: items.title, deadlineAt: items.deadlineAt, firstSeenAt: items.firstSeenAt, ownerSubmitted: items.ownerSubmitted, courseId: items.courseId, courseTitle: courses.title })
    .from(items)
    .innerJoin(courses, eq(items.courseId, courses.id))
    .where(and(eq(items.type, "assignment"), isNull(items.removedAt), gt(items.deadlineAt, now), lte(items.deadlineAt, new Date(now.getTime() + windowMs))));
}
