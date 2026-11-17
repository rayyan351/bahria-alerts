import { describe, expect, it } from "vitest";
import { isPortalError } from "../../src/errors.js";
import {
  parseAnnouncements,
  parseAssignments,
  parseLectureNotes,
  parsePageContext,
  parseQuizzes,
} from "../../src/lms/parsers.js";
import { FAKE_STUDENT_ID, lmsPage, lmsPageOpaque } from "../helpers.js";

const expectPortalError = (fn: () => unknown, code: Parameters<typeof isPortalError>[1]) => {
  try {
    fn();
  } catch (err) {
    expect(isPortalError(err, code), `expected ${code}, got ${String(err)}`).toBe(true);
    return;
  }
  throw new Error(`expected ${code} to be thrown`);
};

describe("parsePageContext", () => {
  const ctx = parsePageContext(lmsPage("assignments-basic.table.html"));

  it("reads semesters, newest first, with the selected one marked", () => {
    expect(ctx.semesters[0]).toMatchObject({ code: "20263", label: "Fall-2026", encodedId: "MjAyNjM%3D", selected: true });
    expect(ctx.semesters.filter((s) => s.selected)).toHaveLength(1);
  });

  it("reads every course with its decoded offered-course id", () => {
    expect(ctx.courses).toHaveLength(9);
    expect(ctx.courses.find((c) => c.offeredCourseId === "151745")).toMatchObject({
      encodedId: "MTUxNzQ1",
      title: "Data Structures & Algorithm",
      selected: true,
    });
  });

  it("skips the 'Select Course' placeholder", () => {
    expect(ctx.courses.some((c) => c.title === "Select Course")).toBe(false);
  });
});

describe("parseAssignments", () => {
  it("parses a basic course", () => {
    const items = parseAssignments(lmsPage("assignments-basic.table.html"));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      key: "1::searching algorithm#1",
      number: "1",
      title: "Searching Algorithm",
      fileName: "DSA-Assignment-1-Searching.pdf",
      solutionFileName: null,
      deadline: { iso: "2026-10-18T00:00:00+05:00", raw: "18 October 2026-12:00 am" },
      originalDeadline: { iso: "2026-10-18T00:00:00+05:00" },
      extension: null,
      actionText: "Deadline Exceeded",
      personal: { submitted: true, marks: null },
    });
  });

  it("uses the extended deadline when there is one, and keeps the original", () => {
    const [first] = parseAssignments(lmsPage("assignments-extended.table.html"));
    expect(first!.deadline?.iso).toBe("2026-11-12T12:45:00+05:00");
    expect(first!.originalDeadline?.iso).toBe("2026-10-02T23:45:00+05:00");
    expect(first!.extension).toEqual({ label: "Extended", missingOnly: false });
  });

  it("recognises 'extended only for missing'", () => {
    const [first] = parseAssignments(lmsPage("assignments-marked.table.html"));
    expect(first!.extension).toEqual({ label: "Extended only for missing", missingOnly: true });
    expect(first!.deadline?.iso).toBe("2026-11-11T17:00:00+05:00");
  });

  it("gives duplicate rows distinct, stable keys", () => {
    const items = parseAssignments(lmsPage("assignments-extended.table.html"));
    const mids = items.filter((i) => i.title === "Mid Lab Exam");
    expect(mids.map((m) => m.key)).toEqual(["8::mid lab exam#1", "8::mid lab exam#2"]);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("detects open assignments and missing submissions", () => {
    const items = parseAssignments(lmsPage("assignments-extended.table.html"));
    const numpy = items.find((i) => i.number === "10")!;
    expect(numpy.actionText).toBe("Submit");
    expect(numpy.personal.submitted).toBe(false);
    expect(numpy.fileName).toBe("PAI-LAB9-UPDATED-13112026-123005pm.docx");
  });

  it("reads marks and released solutions", () => {
    const [first, second] = parseAssignments(lmsPage("assignments-marked.table.html"));
    expect(first!.personal.marks).toBe("4.000");
    expect(second!.solutionFileName).toBe("Communication-Assignment-2-Solution.pdf");
    expect(second!.fileName).toBe("Communication-Assignment-2.pdf");
  });

  it("never leaks the student id from download keys", () => {
    const json = JSON.stringify(parseAssignments(lmsPage("assignments-extended.table.html")));
    expect(json).not.toContain(FAKE_STUDENT_ID);
    expect(json).not.toContain("Download.php");
  });

  it("returns an empty list for the 'select a course' placeholder", () => {
    expect(parseAssignments(lmsPage("assignments-no-course.table.html"))).toEqual([]);
  });

  it("throws LAYOUT_CHANGED when a column is renamed", () => {
    const html = lmsPage("assignments-basic.table.html").replace(">Deadline</th>", ">Due Date</th>");
    expectPortalError(() => parseAssignments(html), "LAYOUT_CHANGED");
  });

  it("throws LAYOUT_CHANGED when a column is added", () => {
    const html = lmsPage("assignments-basic.table.html").replace(
      '<th width="10%">Deadline</th>',
      '<th width="10%">Deadline</th><th>Weight</th>',
    );
    expectPortalError(() => parseAssignments(html), "LAYOUT_CHANGED");
  });

  it("throws LAYOUT_CHANGED when the table is missing", () => {
    const html = lmsPage("assignments-basic.table.html").replace(/<table[\s\S]*<\/table>/, "<p>Maintenance</p>");
    expectPortalError(() => parseAssignments(html), "LAYOUT_CHANGED");
  });

  it("throws SESSION_EXPIRED for a page that isn't a logged-in LMS page", () => {
    expectPortalError(() => parseAssignments("<html><head><title>LMS | Login</title></head><body><form></form></body></html>"), "SESSION_EXPIRED");
  });
});

describe("parseLectureNotes", () => {
  const notes = parseLectureNotes(lmsPage("lecture-notes.table.html"));

  it("reads weeks, titles and every file", () => {
    expect(notes).toHaveLength(3);
    expect(notes[1]).toMatchObject({
      key: "2::searching algorithm#1",
      week: "2",
      title: "Searching Algorithm",
      fileNames: ["Week-02-Searching.pptx", "Week-02-Binary-Search-Notes.pdf"],
      videoLinks: ["https://www.youtube.com/watch?v=example"],
      remarks: "Read chapter 3",
    });
  });
});

describe("empty states", () => {
  it("quizzes", () => {
    expect(parseQuizzes(lmsPage("quizzes-empty.table.html"))).toEqual([]);
  });

  it("announcements", () => {
    expect(parseAnnouncements(lmsPage("announcements-empty.table.html"))).toEqual([]);
  });
});

describe("the LMS since 17 Nov 2026: opaque ids and download keys", () => {
  it("reads semesters from their labels and keeps each token to put back in URLs", () => {
    const ctx = parsePageContext(lmsPageOpaque("assignments-basic.table.html"));
    expect(ctx.semesters.map((s) => s.code)).toEqual(["20263", "20262", "20261", "20253", "20252", "20251", "20193"]);
    expect(ctx.semesters[0]).toMatchObject({ label: "Fall-2026", selected: true });
    expect(ctx.semesters[0]!.encodedId).toMatch(/^A[\w-]+$/);
  });

  it("lists every course with its token and title, and no offered-course id (it isn't on the page any more)", () => {
    const ctx = parsePageContext(lmsPageOpaque("assignments-basic.table.html"));
    expect(ctx.courses).toHaveLength(9);
    expect(ctx.courses.find((c) => c.selected)).toMatchObject({ title: "Data Structures & Algorithm", offeredCourseId: null });
    expect(ctx.courses.every((c) => /^A[\w-]+$/.test(c.encodedId))).toBe(true);
  });

  it("assignments still parse; file names are unknown, but whether the files and solution are there is not", () => {
    const [first, second] = parseAssignments(lmsPageOpaque("assignments-marked.table.html"));
    expect(first).toMatchObject({ fileName: null, hasFile: true, hasSolution: false });
    expect(second).toMatchObject({ fileName: null, solutionFileName: null, hasFile: true, hasSolution: true });
    expect(parseAssignments(lmsPage("assignments-marked.table.html"))[1]).toMatchObject({ hasFile: true, hasSolution: true });
  });

  it("lecture notes count their files when the names can't be read", () => {
    const weeks = parseLectureNotes(lmsPageOpaque("lecture-notes.table.html"));
    expect(weeks.map((w) => [w.week, w.fileNames.length, w.fileCount])).toEqual([["1", 0, 1], ["2", 0, 2], ["3", 0, 1]]);
    expect(parseLectureNotes(lmsPage("lecture-notes.table.html"))[1]).toMatchObject({ fileCount: 2, fileNames: ["Week-02-Searching.pptx", "Week-02-Binary-Search-Notes.pdf"] });
  });
});
