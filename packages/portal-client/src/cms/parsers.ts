import { load } from "cheerio";
import { PortalError } from "../errors.js";
import { cell, cleanText, readTable } from "../parse/table.js";

/*
 * CMS parsers. Column names come from the live pages (15 Nov 2026; attendance re-checked 16 Nov 2026;
 * results re-checked 4 Dec 2026, its fixture is a scrubbed real capture).
 * TODO(verify): the attendance fixture is rebuilt from the observed structure, not saved from the
 * live HTML. Replace it with a scrubbed real capture (see README).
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

/** One semester's table on the results page. Checked live on 4 Dec 2026. */
export interface CmsResultSemester {
  /** Position of the table on the page (0 = first, the oldest semester). */
  position: number;
  /** The table's caption, the semester: "Fall-2026". */
  label: string;
  /** The semester's GPA and the CGPA after it; null until posted ("N/A"). */
  gpa: number | null;
  cgpa: number | null;
  /** False when the table had no "GPA: …, CGPA: …" row: then gpa and cgpa are null because they couldn't be read. */
  summaryFound: boolean;
  courses: CmsResultRow[];
}

/** The last row of each semester table: `<td colspan="8"><strong>GPA:</strong> 3.26, <strong>CGPA:</strong> 3.26</td>`. */
const SUMMARY = /^GPA:\s*(\d+(?:\.\d+)?|N\/A)\s*,\s*CGPA:\s*(\d+(?:\.\d+)?|N\/A)$/i;
const MAX_GPA = 4;

function gradePointAverage(raw: string, what: string): number | null {
  if (/^N\/A$/i.test(raw)) return null;
  const value = Number(raw);
  // A GPA outside 0-4 means the row no longer means what we think: never alert from it.
  if (!Number.isFinite(value) || value < 0 || value > MAX_GPA) {
    throw new PortalError("LAYOUT_CHANGED", `${what} out of range on the results page`, { page: "cms-results", value: raw });
  }
  return value;
}

export function parseResultSemesters(html: string): CmsResultSemester[] {
  const $ = load(html);
  const tables = $("table")
    .filter((_, t) => /Grade Points/i.test($(t).find("tr").first().text()))
    .toArray();

  return tables.map((t, position) => {
    const table = $(t);
    const { rows } = readTable($, table, RESULT_HEADERS, "cms-results");
    const summaryText = table
      .find("tr")
      .toArray()
      .map((tr) => cleanText($(tr).text()))
      .find((text) => SUMMARY.test(text));
    const match = summaryText ? SUMMARY.exec(summaryText) : null;
    const courses = rows.map((row) => {
      const grade = cleanText(cell($, row, 5).text());
      const points = cleanText(cell($, row, 6).text());
      return {
        tableIndex: position,
        courseCode: cleanText(cell($, row, 1).text()),
        courseTitle: cleanText(cell($, row, 2).text()),
        creditHours: toNumber(cleanText(cell($, row, 4).text())),
        grade: grade && grade !== "N/A" ? grade : null,
        gradePoints: points && points !== "N/A" ? toNumber(points) : null,
      };
    });
    return {
      position,
      label: cleanText(table.children("caption").first().text()) || `Semester ${position + 1}`,
      gpa: match ? gradePointAverage(match[1]!, "GPA") : null,
      cgpa: match ? gradePointAverage(match[2]!, "CGPA") : null,
      summaryFound: match !== null,
      courses,
    };
  });
}

/** Every course row on the results page, oldest semester first. */
export function parseResults(html: string): CmsResultRow[] {
  return parseResultSemesters(html).flatMap((s) => s.courses);
}
