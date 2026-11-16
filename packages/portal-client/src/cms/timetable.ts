import { load } from "cheerio";
import { PortalError } from "../errors.js";
import { cleanText } from "../parse/table.js";

/*
 * The CMS "Time Table" page (/Sys/Student/CourseRegistration/TimeTable.aspx), checked live on
 * 16 Nov 2026. The grid is drawn by JavaScript from JSON in a hidden field, `BodyPH_hfCalendarJson`:
 *   { semester: "Fall-2026", eventsData: [{ weekDay: 1..7, timeSlot: "0…01111…0", timing: "09:30 AM - 10:30 AM",
 *     data: { offeredCourseID: 151745, courseTitle, className, facultyMemberName, roomName, … } }] }
 * `timeSlot` is 96 characters, one per 15 minutes of the day; the 1s are the class.
 * Kept: what the attendance rule and the Today screen need, including the room (class-wide). Teacher names are dropped.
 */

const FIELD_ID = "BodyPH_hfCalendarJson";
const SLOTS_PER_DAY = 96;

export interface CmsTimetableClass {
  /** Same id as the LMS course (`offeredCourseId` in the db), as a string. */
  offeredCourseId: string;
  /** As on the attendance page's "Offered Course Title" column. */
  courseTitle: string;
  /** e.g. "BS (AI)-3 (A) Morning", as on the attendance page's "Class" column. */
  className: string;
  /** 1 = Monday … 7 = Sunday. */
  weekDay: number;
  /** Minutes after midnight, Pakistan time. */
  startMinute: number;
  minutes: number;
  /** e.g. "E-307". Null when the timetable shows none. */
  room: string | null;
}

export interface CmsTimetable {
  /** e.g. "Fall-2026". */
  semester: string;
  classes: CmsTimetableClass[];
}

const layout = (message: string, details: Record<string, unknown> = {}) => new PortalError("LAYOUT_CHANGED", message, { page: "cms-timetable", ...details });

export function parseTimetable(html: string): CmsTimetable {
  const $ = load(html);
  const field = $(`#${FIELD_ID}`);
  if (field.length === 0) throw layout("No timetable data field");
  const raw = field.attr("value") ?? "";
  if (!raw.trim()) return { semester: "", classes: [] };

  let json: { semester?: unknown; eventsData?: unknown };
  try {
    json = JSON.parse(raw);
  } catch {
    throw layout("Timetable data is not JSON");
  }
  if (!Array.isArray(json.eventsData)) throw layout("Timetable data has no eventsData list");

  const classes = json.eventsData.map((e: any, i: number): CmsTimetableClass => {
    const slot = typeof e?.timeSlot === "string" ? e.timeSlot : "";
    const d = e?.data ?? {};
    const weekDay = Number(e?.weekDay);
    const courseId = d.offeredCourseID;
    if (slot.length !== SLOTS_PER_DAY || !/^[01]+$/.test(slot) || !slot.includes("1")) throw layout("Unexpected timeSlot", { index: i });
    if (!Number.isInteger(weekDay) || weekDay < 1 || weekDay > 7) throw layout("Unexpected weekDay", { index: i });
    if ((typeof courseId !== "number" && typeof courseId !== "string") || typeof d.courseTitle !== "string") throw layout("Class without a course", { index: i });
    const first = slot.indexOf("1");
    const count = [...slot].filter((c) => c === "1").length;
    return {
      offeredCourseId: String(courseId),
      courseTitle: cleanText(d.courseTitle),
      className: cleanText(typeof d.className === "string" ? d.className : ""),
      weekDay,
      startMinute: first * 15,
      minutes: count * 15,
      room: typeof d.roomName === "string" && d.roomName.trim() ? cleanText(d.roomName) : null,
    };
  });
  return { semester: typeof json.semester === "string" ? json.semester : "", classes };
}
