import { sql } from "drizzle-orm";
import type { SurveyPrefs } from "@bahria-alerts/core";
import type { SurveyQuestion } from "@bahria-alerts/portal-client";
import { boolean, check, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => ts("created_at").notNull().defaultNow();

/** People who receive alerts. Deleting a user deletes everything below that belongs to them. */
export const users = pgTable("users", {
  id: id(),
  /** Optional: students sign in with their CMS account, so an email is only needed for email alerts. */
  email: text("email").unique(),
  name: text("name"),
  /** Runs the service: gets admin warnings about the checker itself. */
  isOwner: boolean("is_owner").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/**
 * A student's CMS account, used read-only to fetch their courses, attendance, results and
 * submission state. Kept apart from `users` so the sealed password is never selected by accident.
 */
export const portalAccounts = pgTable(
  "portal_accounts",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    /** Normalised: trimmed, upper case. */
    enrollment: text("enrollment").notNull().unique(),
    campusId: text("campus_id").notNull().default("2"),
    /** Sealed with the vault public key (packages/vault). Null for the owner, whose password comes from env. */
    sealedPassword: text("sealed_password"),
    /** active | wrong_password (paused until they sign in again) | needs_signin (password can't be opened) */
    status: text("status").notNull().default("active"),
    /** Wrong-password answers in a row. At 2 the account pauses so the CMS never locks it. */
    loginFailures: integer("login_failures").notNull().default(0),
    /** Set while mandatory teacher surveys block this student's LMS. */
    surveyLockedAt: ts("survey_locked_at"),
    /** When this student's personal pages (attendance, results, submissions) are next due. */
    nextCheckAt: ts("next_check_at").notNull().defaultNow(),
    /** Last time their personal pages were all read successfully. Shown as "last checked". */
    lastCheckedAt: ts("last_checked_at"),
    /** Last time their attendance page was read: by a full personal check, or a quick "mark watch" look after class. */
    attendanceCheckedAt: ts("attendance_checked_at"),
    /** Last time their community services page was read. Null = never: the first read is a silent baseline. */
    communityCheckedAt: ts("community_checked_at"),
    lastSignInAt: ts("last_sign_in_at"),
    /** Error code of the last check that went wrong, cleared by the next good one. */
    lastErrorCode: text("last_error_code"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("portal_accounts_next_check_idx").on(t.nextCheckAt)],
);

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

/** Which courses each student takes, as their own LMS shows it. Refreshed on each of their checks. */
export const enrollments = pgTable(
  "enrollments",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    /** The student turned off alerts for this course. */
    muted: boolean("muted").notNull().default(false),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseId] }), index("enrollments_course_idx").on(t.courseId)],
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
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    missingCount: integer("missing_count").notNull().default(0),
    removedAt: ts("removed_at"),
  },
  (t) => [uniqueIndex("items_course_type_key_uq").on(t.courseId, t.type, t.key), index("items_deadline_idx").on(t.deadlineAt)],
);

/** One student's own state for one item, e.g. whether they submitted it. Personal: never class-wide. */
export const itemStatus = pgTable(
  "item_status",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull().references(() => items.id, { onDelete: "cascade" }),
    submitted: boolean("submitted").notNull(),
    checkedAt: ts("checked_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

/** Something worth telling people about. Written in the same transaction as the item change behind it. */
export const events = pgTable(
  "events",
  {
    id: id(),
    kind: text("kind").notNull(),
    /** "class": everyone taking `courseId` (everyone, when no course). "personal": only `userId`. */
    audience: text("audience").notNull(),
    /** Set for personal events (attendance, results, account problems). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => items.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Set for events that must exist at most once, e.g. a reminder for one item and deadline. */
    dedupeKey: text("dedupe_key").unique(),
    createdAt: createdAt(),
  },
  (t) => [index("events_created_idx").on(t.createdAt), index("events_user_idx").on(t.userId), index("events_course_idx").on(t.courseId)],
);

/** A browser or installed app that accepted push notifications. One person can have several. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** Shown in settings so people can tell their devices apart. */
    deviceLabel: text("device_label"),
    createdAt: createdAt(),
    lastSuccessAt: ts("last_success_at"),
    /** Failed sends in a row (not counting "gone", which deletes the row). */
    failures: integer("failures").notNull().default(0),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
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
    creditHours: real("credit_hours"),
    /** How often the course meets: from the CMS timetable, else estimated from credit hours. Sets the 25% allowance. */
    weeklyHours: real("weekly_hours"),
    /** One class's length when they are all the same; null otherwise. */
    sessionHours: real("session_hours"),
    /** timetable | credits | null (unknown) */
    scheduleSource: text("schedule_source"),
    /** When the timetable was last read for this row. The timetable is re-read at most once a day. */
    scheduleCheckedAt: ts("schedule_checked_at"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseCode] })],
);

/**
 * A student's class times from their CMS timetable, for the Today screen and after-class checks.
 * Replaced whenever the timetable is read (at most once a day). Class-wide facts only: no teachers.
 */
export const timetableClasses = pgTable(
  "timetable_classes",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** 1 = Monday … 7 = Sunday. */
    weekDay: integer("week_day").notNull(),
    /** Minutes after midnight, Pakistan time. */
    startMinute: integer("start_minute").notNull(),
    minutes: integer("minutes").notNull(),
    offeredCourseId: text("offered_course_id").notNull(),
    courseTitle: text("course_title").notNull(),
    /** The attendance page's code for this course, when matched. */
    courseCode: text("course_code"),
    room: text("room"),
  },
  (t) => [index("timetable_classes_user_idx").on(t.userId)],
);

export const resultSnapshots = pgTable(
  "result_snapshots",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    resultKey: text("result_key").notNull(),
    courseCode: text("course_code").notNull(),
    courseTitle: text("course_title").notNull(),
    grade: text("grade"),
    /** The semester the course was taken in ("Fall-2026"), its credit hours and grade points. Null on rows saved before 4 Dec 2026. */
    semester: text("semester"),
    creditHours: real("credit_hours"),
    gradePoints: doublePrecision("grade_points"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.resultKey] })],
);

/** Each semester on a student's CMS results page: its GPA and the CGPA after it (null until posted). Personal. */
export const resultSemesters = pgTable(
  "result_semesters",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    position: integer("position").notNull(),
    gpa: doublePrecision("gpa"),
    cgpa: doublePrecision("cgpa"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.label] }),
    check("result_semesters_gpa_range", sql`(${t.gpa} IS NULL OR ${t.gpa} BETWEEN 0 AND 4) AND (${t.cgpa} IS NULL OR ${t.cgpa} BETWEEN 0 AND 4)`),
  ],
);

/**
 * A student's exam seating plan from the CMS, read generically (each table's caption, headers and
 * cells as plain text) until a real published plan has been seen. Personal: shown only to them.
 */
export const examSeating = pgTable(
  "exam_seating",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    /** none | published */
    state: text("state").notNull(),
    /** Hash of the plan's content; a new value means the plan changed. */
    fingerprint: text("fingerprint"),
    tables: jsonb("tables").$type<{ caption: string | null; headers: string[]; rows: string[][] }[]>().notNull().default([]),
    /** When this plan (this fingerprint) was first seen. */
    publishedAt: ts("published_at"),
    checkedAt: ts("checked_at").notNull(),
  },
  (t) => [check("exam_seating_state", sql`${t.state} IN ('none', 'published')`)],
);

/**
 * A student's credited community service activities (CMS → Exams → Community Services), as last read.
 * Personal: shown only to them. The CMS has no ids, so an activity is its semester, organisation and date.
 */
export const communityServices = pgTable(
  "community_services",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    activityKey: text("activity_key").notNull(),
    semester: text("semester").notNull(),
    organization: text("organization").notNull(),
    jobTitle: text("job_title"),
    completedOn: date("completed_on", { mode: "string" }),
    hours: real("hours").notNull(),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.activityKey] }), check("community_services_hours", sql`${t.hours} >= 0`)],
);

/**
 * How a student deals with the CMS teacher surveys: "manual" (they fill them on the CMS) or "auto"
 * (the checker fills them with the answers in `prefs`, which they saw and confirmed). Personal.
 */
export const surveyPrefs = pgTable(
  "survey_prefs",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    /** manual | auto */
    mode: text("mode").notNull().default("manual"),
    prefs: jsonb("prefs").$type<SurveyPrefs>().notNull(),
    /** When they last turned on "Fill them for me" after seeing the answers. */
    confirmedAt: ts("confirmed_at"),
    /** Why filling stopped for them (e.g. the CMS didn't take a survey); cleared when they save again. */
    stoppedReason: text("stopped_reason"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("survey_prefs_mode", sql`${t.mode} IN ('manual', 'auto')`)],
);

/**
 * The survey forms seen on the CMS: their questions and choices, no answers and no tokens. The same
 * for every student, so anyone can pick answers before their own surveys are filled.
 */
export const surveyForms = pgTable("survey_forms", {
  formName: text("form_name").primaryKey(),
  formNumber: integer("form_number"),
  questions: jsonb("questions").$type<SurveyQuestion[]>().notNull(),
  seenAt: ts("seen_at").notNull(),
});

/** Each student's pending teacher surveys, as their QA Surveys list last showed them. Replaced on each read. */
export const surveyPending = pgTable(
  "survey_pending",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** semester|form|course label: stable across page loads (the Evaluate tokens are not). */
    surveyKey: text("survey_key").notNull(),
    semester: text("semester").notNull(),
    formName: text("form_name").notNull(),
    courseLabel: text("course_label").notNull(),
    seenAt: ts("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.surveyKey] })],
);

/**
 * Every survey the checker sent (or chose not to send) for a student, and how it went. Answers are
 * not kept here: only which preset applied. Lets the app show what was done, and stops blind resends.
 */
export const surveySubmissions = pgTable(
  "survey_submissions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    surveyKey: text("survey_key").notNull(),
    formName: text("form_name").notNull(),
    courseLabel: text("course_label").notNull(),
    preset: text("preset").notNull(),
    /** accepted | not_accepted | unanswerable | error */
    outcome: text("outcome").notNull(),
    /** Safe detail: an error code, or which questions couldn't be answered. */
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [
    index("survey_submissions_user_idx").on(t.userId, t.createdAt),
    check("survey_submissions_outcome", sql`${t.outcome} IN ('accepted', 'not_accepted', 'unanswerable', 'error')`),
  ],
);

/**
 * A signed-in browser. The cookie holds a random token; only its SHA-256 is stored, so a copy of
 * this table can't be used to sign in. Deleting the user signs them out everywhere.
 */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: ts("expires_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    /** Shown in settings ("Chrome on Android"), so people can recognise their sessions. */
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

/**
 * Sign-in attempts, for rate limiting. Every attempt is a real CMS login, and too many wrong
 * passwords could get a student's CMS account locked. `key` is "enrollment:<hash>" or "ip:<hash>".
 */
export const signInAttempts = pgTable(
  "sign_in_attempts",
  {
    id: id(),
    key: text("key").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("sign_in_attempts_key_at_idx").on(t.key, t.at)],
);

/** Small key/value store for worker state (survey lock, login failures, alert throttles). */
/**
 * A read-only key for the Android home-screen widget: it can fetch the owner's Today card and
 * nothing else. Only its SHA-256 is stored. Students can have one per phone and revoke any of them.
 */
export const widgetKeys = pgTable(
  "widget_keys",
  {
    id: id(),
    keyHash: text("key_hash").notNull().unique(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    /** Updated at most every 10 minutes, so settings can show which widgets are still in use. */
    lastUsedAt: ts("last_used_at"),
    /** The app's Firebase Cloud Messaging token, so the checker can wake the widget the moment a mark is found. */
    pushToken: text("push_token"),
  },
  (t) => [index("widget_keys_user_idx").on(t.userId)],
);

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
