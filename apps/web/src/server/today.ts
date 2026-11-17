import { markFor, nextClassDay, pktDay, sittingsOn, type AttendanceState, type MarkEvent, type Sitting, type SittingMark } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { and, eq, gte } from "drizzle-orm";
import { getAttendance } from "./attendance.js";
import type { WebDeps } from "./deps.js";

const { events, portalAccounts, timetableClasses } = schema;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface TodayClass {
  courseTitle: string;
  courseCode: string | null;
  room: string | null;
  start: string;
  end: string;
  /** For today's classes: marked present/absent yet (as far as the checker has seen). Null for later days. */
  mark: SittingMark | null;
  /** What's left of the course's semester allowance, when known. */
  allowance: { state: AttendanceState; leftHours: number | null; classesLeft: number | null; overByHours: number | null } | null;
}

export interface Today {
  now: string;
  /** The student's timetable has been read at least once. */
  hasTimetable: boolean;
  /** Last time their attendance was read, and when it is read next (sooner just after a class). */
  checkedAt: string | null;
  nextCheckAt: string | null;
  today: TodayClass[];
  /** The next day with classes, for after today's are over (or a day off). */
  next: { daysAhead: number; date: string; classes: TodayClass[] } | null;
}

const latest = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : (a ?? b));

/** One student's day: their classes, whether each finished one was marked, and how much each course allows. */
export async function getToday(deps: WebDeps, userId: string): Promise<Today> {
  const now = deps.now();
  const { weekDay, midnight } = pktDay(now);

  const [slots, [account], marks, attendance] = await Promise.all([
    deps.db.select().from(timetableClasses).where(eq(timetableClasses.userId, userId)),
    deps.db
      .select({ lastCheckedAt: portalAccounts.lastCheckedAt, attendanceCheckedAt: portalAccounts.attendanceCheckedAt, nextCheckAt: portalAccounts.nextCheckAt })
      .from(portalAccounts)
      .where(eq(portalAccounts.userId, userId)),
    deps.db
      .select({ createdAt: events.createdAt, payload: events.payload })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.kind, "attendance_marked"), gte(events.createdAt, midnight))),
    getAttendance(deps, userId),
  ]);

  const markEvents: MarkEvent[] = marks.flatMap((m) =>
    typeof m.payload.courseCode === "string"
      ? [{ courseCode: m.payload.courseCode, createdAt: m.createdAt, presentDelta: Number(m.payload.presentDelta) || 0, absentDelta: Number(m.payload.absentDelta) || 0 }]
      : [],
  );
  const allowanceOf = new Map(attendance.courses.map((c) => [c.code, { state: c.state, leftHours: c.leftHours, classesLeft: c.classesLeft, overByHours: c.overByHours }]));

  const toClass = (s: Sitting, dayStart: Date, mark: SittingMark | null): TodayClass => ({
    courseTitle: s.courseTitle,
    courseCode: s.courseCode,
    room: s.room,
    start: new Date(dayStart.getTime() + s.startMinute * MINUTE).toISOString(),
    end: new Date(dayStart.getTime() + s.endMinute * MINUTE).toISOString(),
    mark,
    allowance: (s.courseCode && allowanceOf.get(s.courseCode)) || null,
  });

  const todays = sittingsOn(slots, weekDay);
  const nextDay = nextClassDay(slots, now);
  const nextStart = nextDay ? new Date(midnight.getTime() + nextDay.daysAhead * DAY) : null;

  return {
    now: now.toISOString(),
    hasTimetable: slots.length > 0,
    // The newest look at their attendance: a full check, or a quick one by the mark watch.
    checkedAt: latest(account?.lastCheckedAt ?? null, account?.attendanceCheckedAt ?? null)?.toISOString() ?? null,
    nextCheckAt: account?.nextCheckAt?.toISOString() ?? null,
    today: todays.map((s) => toClass(s, midnight, markFor(s, todays, markEvents, midnight))),
    next: nextDay && nextStart ? { daysAhead: nextDay.daysAhead, date: nextStart.toISOString(), classes: nextDay.sittings.map((s) => toClass(s, nextStart, null)) } : null,
  };
}
