import { load } from "cheerio";
import { cell, cleanText, readTable } from "../parse/table.js";

/*
 * CMS parsers. Column names come from the live pages (15 Nov 2026; attendance re-checked 16 Nov 2026).
 * TODO(verify): the fixtures for these two pages are rebuilt from the observed structure,
 * not saved from the live HTML. Replace them with scrubbed real captures (see README).
 */

export const ATTENDANCE_HEADERS = [
  "#",
  "Code",
  "Registered Course Title",
  "Credit Hours",
  "Majors",
  "Offered Course Title",
  "Class",
  "Teacher Name",
  "Fee Status",
  "Present Hours",
  "Absent Hours",
  "Total Hours",
  "Actions",
] as const;

export interface CmsAttendanceRow {
  courseCode: string;
  courseTitle: string;
  /** "Offered Course Title": matches the timetable's course title. */
  offeredCourseTitle: string;
  /** e.g. 3 for a theory course, 1 for a lab. 0 if the portal shows none. */
  creditHours: number;
  classSection: string;
  presentHours: number;
  absentHours: number;
  totalHours: number;
  /** As the portal shows it, e.g. 90 for "27.0 :90%". Null if the portal shows none. */
  percentage: number | null;
}

const toNumber = (s: string) => {
  const n = Number.parseFloat(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function parseAttendance(html: string): CmsAttendanceRow[] {
  const $ = load(html);
  const table = $("table")
    .filter((_, t) => cleanText($(t).find("th").first().text()) === "#" && /Present Hours/i.test($(t).text()))
    .first();
  const { rows } = readTable($, table, ATTENDANCE_HEADERS, "cms-attendance");

  return rows.map((row) => {
    const presentText = cleanText(cell($, row, 9).text()); // "27.0 :90%"
    const [presentPart, percentPart] = presentText.split(":");
    return {
      courseCode: cleanText(cell($, row, 1).text()),
      courseTitle: cleanText(cell($, row, 2).text()),
      offeredCourseTitle: cleanText(cell($, row, 5).text()),
      creditHours: toNumber(cleanText(cell($, row, 3).text())),
      classSection: cleanText(cell($, row, 6).text()),
      presentHours: toNumber(presentPart ?? ""),
      absentHours: toNumber(cleanText(cell($, row, 10).text())),
      totalHours: toNumber(cleanText(cell($, row, 11).text())),
      percentage: percentPart && /\d/.test(percentPart) ? toNumber(percentPart) : null,
    };
  });
}

export const RESULT_HEADERS = ["#", "Code", "Title", "Majors", "Credit Hours", "Grade", "Grade Points", "Product"] as const;

export interface CmsResultRow {
  /** Position of the semester table on the page (0 = first). */
  tableIndex: number;
  courseCode: string;
  courseTitle: string;
  creditHours: number;
  /** Null while the result is not posted ("N/A"). */
  grade: string | null;
  gradePoints: number | null;
}

export function parseResults(html: string): CmsResultRow[] {
  const $ = load(html);
  const tables = $("table")
    .filter((_, t) => /Grade Points/i.test($(t).find("tr").first().text()))
    .toArray();

  return tables.flatMap((t, tableIndex) => {
    const { rows } = readTable($, $(t), RESULT_HEADERS, "cms-results");
    return rows.map((row) => {
      const grade = cleanText(cell($, row, 5).text());
      const points = cleanText(cell($, row, 6).text());
      return {
        tableIndex,
        courseCode: cleanText(cell($, row, 1).text()),
        courseTitle: cleanText(cell($, row, 2).text()),
        creditHours: toNumber(cleanText(cell($, row, 4).text())),
        grade: grade && grade !== "N/A" ? grade : null,
        gradePoints: points && points !== "N/A" ? toNumber(points) : null,
      };
    });
  });
}
