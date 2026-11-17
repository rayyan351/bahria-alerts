import { load, type CheerioAPI } from "cheerio";
import { PortalError } from "../errors.js";
import { parsePortalDate, type PortalDate } from "../parse/dates.js";
import { decodeLmsId, fileNameFromDownloadHref, parseSemesterCode, semesterFromLabel, type Semester } from "../parse/ids.js";
import { cell, cleanText, readTable } from "../parse/table.js";

// ---------- shared ----------

export interface LmsCourse {
  /** Value used in the `oc` URL parameter. Since 17 Nov 2026 an opaque token that changes every sign-in (any of them keeps working). */
  encodedId: string;
  /**
   * Numeric offered-course id, e.g. "151745", the same for everyone in a class section. Null when the
   * LMS no longer shows it (opaque ids): callers then find it in the student's CMS timetable by title.
   */
  offeredCourseId: string | null;
  title: string;
}

export interface LmsPageContext {
  semesters: (Semester & { encodedId: string; selected: boolean })[];
  courses: (LmsCourse & { selected: boolean })[];
}

/** Throws SESSION_EXPIRED if the HTML is not a logged-in LMS student page. */
export function assertLmsStudentPage(html: string, page: string): CheerioAPI {
  const $ = load(html);
  const looksLoggedIn = $("#semesterId").length > 0 || /LMS \| Student/i.test($("title").text());
  if (!looksLoggedIn) {
    throw new PortalError("SESSION_EXPIRED", `Not a logged-in LMS page: ${page}`, { page });
  }
  return $;
}

/** A dropdown value we can put back in a URL: old base64 ids or the new base64url tokens. */
export const isLmsId = (v: string) => /^[A-Za-z0-9%+/=_-]{4,400}$/.test(v);

/** Reads the semester and course dropdowns that sit on top of every LMS content page. */
export function parsePageContext(html: string): LmsPageContext {
  const $ = assertLmsStudentPage(html, "context");

  // Until 17 Nov 2026 the values were base64 numbers ("MjAyNjM=" = 20263). Now they are opaque
  // tokens, so the semester comes from its label ("Fall-2026"), and courses keep a null id.
  const semesters = $("#semesterId option")
    .toArray()
    .flatMap((opt) => {
      const encodedId = $(opt).attr("value") ?? "";
      if (!isLmsId(encodedId)) return [];
      const code = decodeLmsId(encodedId);
      const semester = (code ? parseSemesterCode(code) : null) ?? semesterFromLabel(cleanText($(opt).text()));
      return semester ? [{ ...semester, encodedId, selected: $(opt).is("[selected]") }] : [];
    });

  const courses = $("#courseId option")
    .toArray()
    .flatMap((opt) => {
      const encodedId = $(opt).attr("value") ?? "";
      const title = cleanText($(opt).text());
      if (!isLmsId(encodedId) || !title) return [];
      return [{ encodedId, offeredCourseId: decodeLmsId(encodedId), title, selected: $(opt).is("[selected]") }];
    });

  if (semesters.length === 0) {
    throw new PortalError("LAYOUT_CHANGED", "No semesters found in the LMS semester dropdown", { page: "context" });
  }
  return { semesters, courses };
}

/** Gives repeated keys a stable suffix: the same key seen twice becomes key#1, key#2. */
function withOccurrence<T extends { key: string }>(items: T[]): T[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const n = (seen.get(item.key) ?? 0) + 1;
    seen.set(item.key, n);
    return { ...item, key: `${item.key}#${n}` };
  });
}

const normaliseKeyPart = (s: string) => cleanText(s).toLowerCase();

// ---------- assignments ----------

export const ASSIGNMENT_HEADERS = [
  "Assign. No.",
  "Title",
  "Assignment (Solution File) Remarks",
  "Added Submission",
  "Marks Obtained",
  "Returned Submission (Comments)",
  "Action",
  "Deadline",
] as const;

export interface LmsAssignment {
  /** Stable identity within a course: number + title + occurrence. */
  key: string;
  number: string;
  title: string;
  /** File name of the assignment the teacher uploaded, or null. Changes if the teacher re-uploads. */
  fileName: string | null;
  /** File name of the released solution, or null if not released yet. */
  solutionFileName: string | null;
  /**
   * Whether the assignment / solution download links are there. Since 17 Nov 2026 the links no
   * longer carry the file name, so these are how a released solution is noticed.
   */
  hasFile: boolean;
  hasSolution: boolean;
  /** The deadline that applies now: the extended one if there is one, else the original. */
  deadline: PortalDate | null;
  /** The original ("Actual") deadline. */
  originalDeadline: PortalDate | null;
  /** Present when the teacher extended the deadline. */
  extension: { label: string; missingOnly: boolean } | null;
  /** The Action column as shown, e.g. "Submit" or "Deadline Exceeded". Depends on the viewer. */
  actionText: string;
  /** Data that belongs to the logged-in student only. Never include in class-wide alerts. */
  personal: { submitted: boolean; marks: string | null };
}

export function parseAssignments(html: string): LmsAssignment[] {
  const $ = assertLmsStudentPage(html, "assignments");
  const table = readTable($, $("section.content table").first(), ASSIGNMENT_HEADERS, "assignments");

  const items = table.rows.map((row) => {
    const number = cleanText(cell($, row, 0).text());
    const title = cleanText(cell($, row, 1).text());

    // The cell holds an "Assignment" link and, once released, a "Solution" link (else "Not available.").
    const fileLinks = cell($, row, 2)
      .find('a[href*="k="]')
      .toArray()
      .map((a) => ({ label: cleanText($(a).text()).toLowerCase(), fileName: fileNameFromDownloadHref($(a).attr("href")) }));
    const fileName = fileLinks.find((l) => l.label === "assignment")?.fileName ?? null;
    const solutionFileName = fileLinks.find((l) => l.label === "solution")?.fileName ?? null;
    const hasFile = fileLinks.some((l) => l.label === "assignment");
    const hasSolution = fileLinks.some((l) => l.label === "solution");

    const submissionCell = cell($, row, 3);
    const submitted = submissionCell.find('a[href*="k="]').length > 0;

    const marksText = cleanText(cell($, row, 4).text());
    const marks = marksText && !/not marked/i.test(marksText) ? marksText : null;

    const actionText = cleanText(cell($, row, 6).text());

    const deadlineCell = cell($, row, 7);
    const labels = deadlineCell
      .find("[title]")
      .toArray()
      .map((el) => ({ title: cleanText($(el).attr("title") ?? ""), date: parsePortalDate(cleanText($(el).text())) }));
    const actual = labels.find((l) => /^actual$/i.test(l.title));
    const extended = labels.find((l) => /^extended/i.test(l.title));
    const fallback = labels.length === 0 ? parsePortalDate(cleanText(deadlineCell.text())) : null;

    return {
      key: `${normaliseKeyPart(number)}::${normaliseKeyPart(title)}`,
      number,
      title,
      fileName,
      solutionFileName,
      hasFile,
      hasSolution,
      deadline: extended?.date ?? actual?.date ?? fallback,
      originalDeadline: actual?.date ?? fallback,
      extension: extended ? { label: extended.title, missingOnly: /missing/i.test(extended.title) } : null,
      actionText,
      personal: { submitted, marks },
    } satisfies LmsAssignment;
  });

  return withOccurrence(items);
}

// ---------- lecture notes ----------

export const LECTURE_NOTE_HEADERS = [
  "Week #",
  "Lecture Title",
  "Lecture File(s)",
  "Video Link(s)Self Recorded",
  "Video LinkOther/Supplementary",
  "Remarks/Reference",
] as const;

export interface LmsLectureNote {
  key: string;
  week: string;
  title: string;
  fileNames: string[];
  /** How many files the week has. Since 17 Nov 2026 the only way to notice a new file (links no longer name it). */
  fileCount: number;
  videoLinks: string[];
  remarks: string;
}

export function parseLectureNotes(html: string): LmsLectureNote[] {
  const $ = assertLmsStudentPage(html, "lecture-notes");
  const table = readTable($, $("section.content table").first(), LECTURE_NOTE_HEADERS, "lecture-notes");

  const items = table.rows.map((row) => {
    const week = cleanText(cell($, row, 0).text());
    const title = cleanText(cell($, row, 1).text());
    const links = cell($, row, 2).find('a[href*="k="]').toArray();
    const fileNames = links.map((a) => fileNameFromDownloadHref($(a).attr("href"))).filter((f): f is string => f !== null);
    const videoLinks = [3, 4].flatMap((i) =>
      cell($, row, i)
        .find("a[href]")
        .toArray()
        .map((a) => $(a).attr("href")!)
        .filter((href) => /^https?:\/\//i.test(href)),
    );
    return {
      key: `${normaliseKeyPart(week)}::${normaliseKeyPart(title)}`,
      week,
      title,
      fileNames,
      fileCount: links.length,
      videoLinks,
      remarks: cleanText(cell($, row, 5).text()),
    } satisfies LmsLectureNote;
  });

  return withOccurrence(items);
}

// ---------- quizzes ----------

export const QUIZ_HEADERS = ["Quiz No.", "Quiz Title", "Quiz", "Quiz Marks", "Quiz Solution"] as const;

export interface LmsQuiz {
  key: string;
  number: string;
  title: string;
  quizFileName: string | null;
  solutionFileName: string | null;
  hasQuizFile: boolean;
  hasSolution: boolean;
  personal: { marks: string | null };
}

export function parseQuizzes(html: string): LmsQuiz[] {
  const $ = assertLmsStudentPage(html, "quizzes");
  const table = readTable($, $("section.content table").first(), QUIZ_HEADERS, "quizzes");

  const items = table.rows.map((row) => {
    const number = cleanText(cell($, row, 0).text());
    const title = cleanText(cell($, row, 1).text());
    const marksText = cleanText(cell($, row, 3).text());
    const quizLink = cell($, row, 2).find('a[href*="k="]').first();
    const solutionLink = cell($, row, 4).find('a[href*="k="]').first();
    return {
      key: `${normaliseKeyPart(number)}::${normaliseKeyPart(title)}`,
      number,
      title,
      quizFileName: fileNameFromDownloadHref(quizLink.attr("href")),
      solutionFileName: fileNameFromDownloadHref(solutionLink.attr("href")),
      hasQuizFile: quizLink.length > 0,
      hasSolution: solutionLink.length > 0,
      personal: { marks: marksText && marksText !== "---" ? marksText : null },
    } satisfies LmsQuiz;
  });

  return withOccurrence(items);
}

// ---------- announcements ----------

export const ANNOUNCEMENT_HEADERS = ["Sr.No.", "Title", "Announcements", "Posted Date"] as const;

export interface LmsAnnouncement {
  key: string;
  title: string;
  body: string;
  postedAt: PortalDate | null;
  postedRaw: string;
}

export function parseAnnouncements(html: string): LmsAnnouncement[] {
  const $ = assertLmsStudentPage(html, "announcements");
  const table = readTable($, $("section.content table").first(), ANNOUNCEMENT_HEADERS, "announcements");

  const items = table.rows.map((row) => {
    const title = cleanText(cell($, row, 1).text());
    const postedRaw = cleanText(cell($, row, 3).text());
    return {
      // Sr.No. is a display counter that shifts when new ones are added, so it's not part of the key.
      key: `${normaliseKeyPart(title)}::${normaliseKeyPart(postedRaw)}`,
      title,
      body: cleanText(cell($, row, 2).text()),
      postedAt: parsePortalDate(postedRaw),
      postedRaw,
    } satisfies LmsAnnouncement;
  });

  return withOccurrence(items);
}
