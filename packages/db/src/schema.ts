import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => ts("created_at").notNull().defaultNow();

/** People who receive alerts. */
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name"),
  /** Owner of the watcher account. Only the owner receives personal alerts (attendance, results). */
  isOwner: boolean("is_owner").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** One course offering in one semester. `offeredCourseId` is shared by everyone in the section. */
export const courses = pgTable(
  "courses",
  {
    id: id(),
    semesterCode: text("semester_code").notNull(),
    semesterEncodedId: text("semester_encoded_id").notNull(),
    offeredCourseId: text("offered_course_id").notNull(),
    encodedId: text("encoded_id").notNull(),
    title: text("title").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("courses_semester_offering_uq").on(t.semesterCode, t.offeredCourseId)],
);

/** When each (course, item type) was last read successfully. No row yet = the next read is the baseline. */
export const courseChecks = pgTable(
  "course_checks",
  {
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    lastSuccessAt: ts("last_success_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.type] })],
);

/** Assignments, lecture notes, quizzes and announcements as last seen on the LMS. */
export const items = pgTable(
  "items",
  {
    id: id(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    matchHint: text("match_hint"),
    deadlineAt: ts("deadline_at"),
    /** Class-shared fields only. Never personal data. */
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** Personal to the watcher account; used only to skip the owner's own reminders. */
    ownerSubmitted: boolean("owner_submitted"),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    missingCount: integer("missing_count").notNull().default(0),
    removedAt: ts("removed_at"),
  },
  (t) => [uniqueIndex("items_course_type_key_uq").on(t.courseId, t.type, t.key), index("items_deadline_idx").on(t.deadlineAt)],
);

/** Something worth telling people about. Written in the same transaction as the item change behind it. */
export const events = pgTable(
  "events",
  {
    id: id(),
    kind: text("kind").notNull(),
    /** "class" or "owner". */
    audience: text("audience").notNull(),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => items.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Set for events that must exist at most once, e.g. a reminder for one item and deadline. */
    dedupeKey: text("dedupe_key").unique(),
    createdAt: createdAt(),
  },
  (t) => [index("events_created_idx").on(t.createdAt)],
);

/** One event for one person on one channel. The unique key is what makes double-sending impossible. */
export const deliveries = pgTable(
  "deliveries",
  {
    id: id(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    /** pending | sent | failed */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: ts("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("deliveries_event_user_channel_uq").on(t.eventId, t.userId, t.channel), index("deliveries_status_idx").on(t.status)],
);

export const attendanceSnapshots = pgTable(
  "attendance_snapshots",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseCode: text("course_code").notNull(),
    courseTitle: text("course_title").notNull(),
    presentHours: real("present_hours").notNull(),
    absentHours: real("absent_hours").notNull(),
    totalHours: real("total_hours").notNull(),
    percentage: real("percentage"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseCode] })],
);

export const resultSnapshots = pgTable(
  "result_snapshots",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    resultKey: text("result_key").notNull(),
    courseCode: text("course_code").notNull(),
    courseTitle: text("course_title").notNull(),
    grade: text("grade"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.resultKey] })],
);

/** Small key/value store for worker state (survey lock, login failures, alert throttles). */
export const appState = pgTable("app_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** One row per check cycle, for monitoring. */
export const checkRuns = pgTable("check_runs", {
  id: id(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  /** ok | partial | failed | skipped */
  status: text("status").notNull().default("running"),
  errorCode: text("error_code"),
  stats: jsonb("stats").$type<Record<string, unknown>>(),
});
