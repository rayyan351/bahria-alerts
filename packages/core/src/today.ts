/*
 * The student's day: their classes from the CMS timetable, in Pakistan time, and whether each
 * finished class has been marked yet (from the attendance alerts the checker records).
 * Pure: callers pass the clock.
 */

import { attendanceChangeOf } from "./personal.js";

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** One timetable slot as stored for a student. */
export interface ClassSlot {
  /** 1 = Monday … 7 = Sunday. */
  weekDay: number;
  startMinute: number;
  minutes: number;
  courseTitle: string;
  /** The attendance page's course code, when the slot was matched to an attendance row. */
  courseCode: string | null;
  room: string | null;
}

/** One sitting of a course: back-to-back slots of the same course on the same day joined up. */
export interface Sitting {
  courseTitle: string;
  courseCode: string | null;
  room: string | null;
  weekDay: number;
  startMinute: number;
  endMinute: number;
}

/** The Pakistan date of a moment: weekday 1..7 (Mon..Sun), minutes since midnight, and midnight itself. */
export function pktDay(now: Date): { weekDay: number; minute: number; midnight: Date } {
  const local = new Date(now.getTime() + PKT_OFFSET_MS);
  const js = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const midnight = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - PKT_OFFSET_MS);
  return { weekDay: js === 0 ? 7 : js, minute, midnight };
}

const sameCourse = (a: { courseCode: string | null; courseTitle: string }, b: { courseCode: string | null; courseTitle: string }) =>
  a.courseCode && b.courseCode ? a.courseCode === b.courseCode : a.courseTitle === b.courseTitle;

/** The sittings on one weekday, in time order. */
export function sittingsOn(slots: ClassSlot[], weekDay: number): Sitting[] {
  const day = slots.filter((s) => s.weekDay === weekDay).sort((a, b) => a.startMinute - b.startMinute);
  const out: Sitting[] = [];
  for (const s of day) {
    const last = out[out.length - 1];
    if (last && sameCourse(last, s) && s.startMinute <= last.endMinute) {
      last.endMinute = Math.max(last.endMinute, s.startMinute + s.minutes);
      last.room ??= s.room;
    } else {
      out.push({ courseTitle: s.courseTitle, courseCode: s.courseCode, room: s.room, weekDay, startMinute: s.startMinute, endMinute: s.startMinute + s.minutes });
    }
  }
  return out;
}

/** The next weekday (after today) that has classes, within a week, with how many days ahead it is. */
export function nextClassDay(slots: ClassSlot[], now: Date): { daysAhead: number; weekDay: number; sittings: Sitting[] } | null {
  const today = pktDay(now).weekDay;
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const weekDay = ((today - 1 + ahead) % 7) + 1;
    const sittings = sittingsOn(slots, weekDay);
    if (sittings.length > 0) return { daysAhead: ahead, weekDay, sittings };
  }
  return null;
}

/** An attendance alert, as far as marking a class goes. */
export interface MarkEvent {
  courseCode: string;
  createdAt: Date;
  /** Hours of newly marked classes (not the raw change: a correction moves hours without marking a class). */
  presentDelta: number;
  absentDelta: number;
  /** Hours the teacher switched to present / to absent. */
  toPresent?: number;
  toAbsent?: number;
}

/** A stored attendance alert as a MarkEvent; null when it names no course. */
export function markEventOf(payload: Record<string, unknown>, createdAt: Date): MarkEvent | null {
  if (typeof payload.courseCode !== "string") return null;
  const c = attendanceChangeOf(payload);
  return { courseCode: payload.courseCode, createdAt, presentDelta: c.markedPresent, absentDelta: c.markedAbsent, toPresent: c.toPresent, toAbsent: c.toAbsent };
}

export type MarkState = "present" | "absent" | "mixed" | "unmarked";

export interface SittingMark {
  state: MarkState;
  presentHours: number;
  absentHours: number;
}

/**
 * Whether today's sitting was marked: attendance changes for its course that the checker found
 * after the class started. (Teachers can mark a class days later; those show up on the alerts page.)
 * With two sittings of one course in a day, a change belongs to the later one that had started.
 */
export function markFor(sitting: Sitting, todays: Sitting[], events: MarkEvent[], midnight: Date): SittingMark {
  const startOf = (s: Sitting) => midnight.getTime() + s.startMinute * MINUTE_MS;
  const sameDay = todays.filter((t) => t.courseCode && t.courseCode === sitting.courseCode).sort((a, b) => a.startMinute - b.startMinute);
  let present = 0;
  let absent = 0;
  let switched = 0; // + hours to present, - hours to absent
  if (sitting.courseCode) {
    for (const e of events) {
      if (e.courseCode !== sitting.courseCode) continue;
      const at = e.createdAt.getTime();
      if (at < startOf(sitting) || at >= midnight.getTime() + DAY_MS) continue;
      const owner = sameDay.filter((t) => startOf(t) <= at).pop();
      if (owner && owner.startMinute !== sitting.startMinute) continue;
      present += Math.max(0, e.presentDelta);
      absent += Math.max(0, e.absentDelta);
      switched += (e.toPresent ?? 0) - (e.toAbsent ?? 0);
    }
  }
  // A correction found after this class started fixes this class only if it was marked; on its own it
  // may be about any earlier class, so it never makes this one count as marked.
  if (switched > 0) {
    const moved = Math.min(switched, absent);
    absent -= moved;
    present += moved;
  } else if (switched < 0) {
    const moved = Math.min(-switched, present);
    present -= moved;
    absent += moved;
  }
  const state: MarkState = present > 0 && absent > 0 ? "mixed" : present > 0 ? "present" : absent > 0 ? "absent" : "unmarked";
  return { state, presentHours: present, absentHours: absent };
}

/** How long after a class ends the checker looks for its attendance mark. */
export const AFTER_CLASS_CHECK_MS = 15 * MINUTE_MS;

/**
 * The next "just after class" check: 15 minutes after the next class that ends after `now`
 * (today, or tomorrow's first if today's are done). Null with no timetable.
 */
export function nextAfterClassCheck(slots: ClassSlot[], now: Date): Date | null {
  const { weekDay, minute, midnight } = pktDay(now);
  const lead = AFTER_CLASS_CHECK_MS / MINUTE_MS;
  const today = sittingsOn(slots, weekDay).find((s) => s.endMinute + lead > minute);
  if (today) return new Date(midnight.getTime() + (today.endMinute * MINUTE_MS + AFTER_CLASS_CHECK_MS));
  const tomorrowDay = (weekDay % 7) + 1;
  const first = sittingsOn(slots, tomorrowDay)[0];
  return first ? new Date(midnight.getTime() + DAY_MS + first.endMinute * MINUTE_MS + AFTER_CLASS_CHECK_MS) : null;
}
