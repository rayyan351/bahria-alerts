/*
 * The "mark watch": spotting attendance marks within minutes of the teacher submitting them.
 *
 * The CMS tells no one when a class is marked, so the checker has to look. Looking at every
 * student every few minutes would hammer the portal, so it doesn't: a teacher marks a whole
 * class at once, which means one student of that class (a "scout") is enough to notice.
 * When a scout's attendance changes, everyone else in that class is read straight away.
 *
 * Pure: callers pass the clock, the students' timetables and today's attendance alerts.
 */
import { markFor, pktDay, sittingsOn, type ClassSlot, type MarkEvent, type Sitting } from "./today.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Teachers often mark during class: start looking this long after it begins. */
export const WATCH_FROM_START_MS = 10 * MINUTE_MS;
/** Stop looking this long after a class ends (a later mark still arrives with the regular checks). */
export const WATCH_AFTER_END_MS = 4 * HOUR_MS;
/** Nobody's attendance is read again sooner than this by the watch, however the runs fall. */
export const WATCH_MIN_GAP_MS = 4 * MINUTE_MS;

export interface WatchSlot extends ClassSlot {
  /** The CMS offered-course id: the same for everyone in that class. */
  offeredCourseId: string;
}

export interface WatchStudent {
  userId: string;
  slots: WatchSlot[];
  /** This student's attendance alerts since midnight (Pakistan time). */
  marks: MarkEvent[];
  /** Last time their attendance page was read. */
  attendanceCheckedAt: Date | null;
}

/** One class being waited on, and the students in it who haven't got their mark yet. */
export interface WatchGroup {
  key: string;
  courseCode: string;
  courseTitle: string;
  members: string[];
}

/** Same course, same start time, same room: the same class of students, marked by one teacher at once. */
function groupKey(s: Sitting, slots: WatchSlot[]): string | null {
  const slot = slots.find((x) => x.weekDay === s.weekDay && x.startMinute === s.startMinute && x.courseCode === s.courseCode);
  return slot ? `${slot.offeredCourseId}|${s.weekDay}|${s.startMinute}|${s.room ?? ""}` : null;
}

/** The classes waiting for a mark right now, with their unmarked students. */
export function watchGroups(students: WatchStudent[], now: Date): WatchGroup[] {
  const { weekDay, midnight } = pktDay(now);
  const t = now.getTime();
  const groups = new Map<string, WatchGroup>();
  for (const st of students) {
    const todays = sittingsOn(st.slots, weekDay);
    for (const s of todays) {
      // Without the attendance course code we couldn't tell when it's marked, so we'd never stop.
      if (!s.courseCode) continue;
      const start = midnight.getTime() + s.startMinute * MINUTE_MS;
      const end = midnight.getTime() + s.endMinute * MINUTE_MS;
      if (t < start + WATCH_FROM_START_MS || t > end + WATCH_AFTER_END_MS) continue;
      if (markFor(s, todays, st.marks, midnight).state !== "unmarked") continue;
      const key = groupKey(s, st.slots);
      if (!key) continue;
      const g = groups.get(key) ?? { key, courseCode: s.courseCode, courseTitle: s.courseTitle, members: [] };
      g.members.push(st.userId);
      groups.set(key, g);
    }
  }
  return [...groups.values()];
}

/**
 * The fewest students to look at so that every waiting class has one fresh look: whoever was
 * looked at longest ago goes first, so the sign-ins spread across the class. A class where
 * someone was read this run, or within the last few minutes, needs no scout. Students already
 * tried this run (read, or their sign-in failed) are never picked again.
 */
export function pickScouts(
  groups: WatchGroup[],
  students: WatchStudent[],
  now: Date,
  readThisRun: ReadonlySet<string>,
  triedThisRun: ReadonlySet<string> = readThisRun,
): string[] {
  const byId = new Map(students.map((s) => [s.userId, s]));
  const recent = (id: string) => {
    const at = byId.get(id)?.attendanceCheckedAt;
    return readThisRun.has(id) || (at !== null && at !== undefined && now.getTime() - at.getTime() < WATCH_MIN_GAP_MS);
  };
  const open = new Set(groups.filter((g) => !g.members.some(recent)).map((g) => g.key));
  const candidates = [...new Set(groups.flatMap((g) => g.members))].filter((id) => !triedThisRun.has(id)).sort((a, b) => {
    const ta = byId.get(a)?.attendanceCheckedAt?.getTime() ?? 0;
    const tb = byId.get(b)?.attendanceCheckedAt?.getTime() ?? 0;
    return ta - tb || (a < b ? -1 : a > b ? 1 : 0);
  });
  const scouts: string[] = [];
  for (const id of candidates) {
    if (open.size === 0) break;
    const covers = groups.filter((g) => open.has(g.key) && g.members.includes(id));
    if (covers.length === 0) continue;
    scouts.push(id);
    for (const g of covers) open.delete(g.key);
  }
  return scouts;
}

/**
 * After a look found new marks for `userId` in `courseCodes`: the others in those classes, whose
 * marks are almost certainly in too, to be read straight away.
 */
export function classmatesToRead(groups: WatchGroup[], userId: string, courseCodes: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const g of groups) {
    if (!courseCodes.has(g.courseCode) || !g.members.includes(userId)) continue;
    for (const m of g.members) if (m !== userId) out.add(m);
  }
  return [...out];
}
