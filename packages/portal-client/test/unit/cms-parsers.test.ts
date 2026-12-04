import { describe, expect, it } from "vitest";
import { extractHiddenFields, extractLoginError, isCmsLoginPage } from "../../src/cms/login.js";
import { parseAttendance, parseResults, parseResultSemesters } from "../../src/cms/parsers.js";
import { parseExamSeating, SEATING_LIMITS } from "../../src/cms/seating.js";
import { parseTimetable } from "../../src/cms/timetable.js";
import { PortalError } from "../../src/errors.js";
import { isPortalError } from "../../src/errors.js";
import { cmsLoginPage, readFixture } from "../helpers.js";

/** Captured from the live CMS after a failed sign-in (15 Nov 2026). */
const REAL_LOGIN_ERROR =
  '<div class="alert alert-danger alert-dismissible" role="alert"> <button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">×</span></button><strong>Error!</strong> Invalid credentials provided. </div>';

describe("CMS login page", () => {
  it("collects every hidden ASP.NET field", () => {
    const fields = extractHiddenFields(cmsLoginPage());
    expect(fields).toMatchObject({
      __VIEWSTATE: "FAKE_VIEWSTATE_VALUE",
      __EVENTVALIDATION: "FAKE_EVENTVALIDATION_VALUE",
      __VIEWSTATEGENERATOR: "DC96BEAD",
      __EVENTTARGET: "",
      "ctl00$hfJsEnabled": "0",
    });
  });

  it("throws LAYOUT_CHANGED if the form is gone", () => {
    try {
      extractHiddenFields("<html><body>Down for maintenance</body></html>");
      throw new Error("should have thrown");
    } catch (err) {
      expect(isPortalError(err, "LAYOUT_CHANGED")).toBe(true);
    }
  });

  it("reads the error banner", () => {
    expect(extractLoginError(cmsLoginPage(REAL_LOGIN_ERROR))).toBe(
      "Error! Invalid credentials provided.",
    );
    expect(extractLoginError(cmsLoginPage())).toBeNull();
  });

  it("recognises login URLs", () => {
    expect(isCmsLoginPage({ url: "https://cms.bahria.edu.pk/Logins/Student/Login.aspx" })).toBe(true);
    expect(isCmsLoginPage({ url: "https://cms.bahria.edu.pk/Sys/Student/Dashboard.aspx" })).toBe(false);
  });
});

describe("parseAttendance (reconstructed fixture)", () => {
  const rows = parseAttendance(readFixture("cms/attendance.reconstructed.html"));

  it("reads hours and percentage", () => {
    expect(rows[0]).toEqual({
      courseCode: "AIL 202",
      courseTitle: "Programming for Artificial Intelligence",
      offeredCourseTitle: "Programming for Artificial Intelligence",
      creditHours: 1,
      classSection: "BS (AI)-3 (A) Morning",
      presentHours: 27,
      absentHours: 3,
      totalHours: 30,
      percentage: 90,
    });
  });

  it("handles a course with no classes yet", () => {
    expect(rows[1]).toMatchObject({ presentHours: 0, totalHours: 0, percentage: null });
  });

  it("does not expose teacher names", () => {
    expect(JSON.stringify(rows)).not.toContain("TEACHER");
  });
});

describe("parseTimetable (reconstructed fixture)", () => {
  const t = parseTimetable(readFixture("cms/timetable.reconstructed.html"));

  it("reads each class: course, day, start and length, from the hidden JSON field", () => {
    expect(t.semester).toBe("Fall-2026");
    expect(t.classes).toHaveLength(5);
    expect(t.classes[0]).toEqual({ offeredCourseId: "156720", courseTitle: "Linear Algebra", className: "BS (AI)-3 (A) Morning", weekDay: 1, startMinute: 690, minutes: 60, room: "ROOM-1" });
    expect(t.classes[3]).toMatchObject({ courseTitle: "Data Structures & Algorithm Lab", startMinute: 510, minutes: 180 });
  });

  it("keeps no teacher names", () => {
    expect(JSON.stringify(t)).not.toMatch(/TEACHER|BLOCK/);
  });

  it("an empty timetable is fine; a changed page is LAYOUT_CHANGED", () => {
    expect(parseTimetable('<input id="BodyPH_hfCalendarJson" value="" />')).toEqual({ semester: "", classes: [] });
    const bad = (html: string) => expect(() => parseTimetable(html)).toThrowError(PortalError);
    bad("<html><body>no field</body></html>");
    bad('<input id="BodyPH_hfCalendarJson" value="not json" />');
    bad('<input id="BodyPH_hfCalendarJson" value="{&quot;eventsData&quot;:{}}" />');
    bad(`<input id="BodyPH_hfCalendarJson" value="{&quot;eventsData&quot;:[{&quot;weekDay&quot;:9,&quot;timeSlot&quot;:&quot;${"1".repeat(96)}&quot;,&quot;data&quot;:{&quot;offeredCourseID&quot;:1,&quot;courseTitle&quot;:&quot;X&quot;}}]}" />`);
  });
});

describe("results page (scrubbed live capture)", () => {
  const html = readFixture("cms/results.html");
  const rows = parseResults(html);
  const semesters = parseResultSemesters(html);

  it("reads every semester table and skips the profile table", () => {
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.tableIndex)).toEqual([0, 0, 1, 2, 2]);
    expect(JSON.stringify(semesters)).not.toMatch(/STUDENT NAME|FATHER NAME/);
  });

  it("treats N/A as not posted", () => {
    expect(rows[3]).toMatchObject({ courseCode: "AIL 202", grade: null, gradePoints: null });
    expect(rows[1]).toMatchObject({ courseCode: "CSC 110", grade: "B+", gradePoints: 3.33, creditHours: 3 });
  });

  it("reads each semester's label, GPA and CGPA, null until posted", () => {
    expect(semesters.map(({ position, label, gpa, cgpa, summaryFound }) => ({ position, label, gpa, cgpa, summaryFound }))).toEqual([
      { position: 0, label: "Fall-2025", gpa: 3.17, cgpa: 3.17, summaryFound: true },
      { position: 1, label: "Spring-2026", gpa: 3.67, cgpa: 3.37, summaryFound: true },
      { position: 2, label: "Fall-2026", gpa: null, cgpa: null, summaryFound: true },
    ]);
  });

  it("keeps the courses but flags a semester whose GPA row is missing", () => {
    const [s] = parseResultSemesters(html.replace(/<tr> <td colspan="8"[^]*?<\/tr>/, ""));
    expect(s).toMatchObject({ label: "Fall-2025", gpa: null, cgpa: null, summaryFound: false });
    expect(s!.courses).toHaveLength(2);
  });

  it("refuses a GPA outside 0-4 instead of alerting from it", () => {
    expect(() => parseResultSemesters(html.replace("3.17, <strong>CGPA:</strong> 3.17", "31.7, <strong>CGPA:</strong> 3.17"))).toThrowError(PortalError);
  });
});

describe("exam seating plan", () => {
  const at = (path: string) => `https://cms.bahria.edu.pk${path}`;

  it("no plan yet: the CMS sends you to the dashboard with a message (live, 4 Dec 2026)", () => {
    expect(parseExamSeating({ url: at("/Sys/Student/Dashboard.aspx"), body: readFixture("cms/seating-none.html") })).toEqual({ state: "none" });
  });

  it("a published plan: every table but the profile, as text, within limits", () => {
    const plan = parseExamSeating({ url: at("/Sys/Student/ExamSeatingPlan/ExamSeats"), body: readFixture("cms/seating.reconstructed.html") });
    expect(plan).toMatchObject({
      state: "published",
      tables: [{
        caption: "Final Examination Fall-2026",
        headers: ["#", "Course", "Date", "Time", "Room", "Seat No."],
        rows: [
          ["1", "Linear Algebra", "12-Jan-2027", "09:00 AM - 12:00 PM", "Hall-A", "A-17"],
          ["2", "Data Structures & Algorithm", "14-Jan-2027", "01:30 PM - 04:30 PM", "Lab-3", "C-04"],
        ],
      }],
    });
    expect(JSON.stringify(plan)).not.toMatch(/STUDENT NAME|FATHER NAME|menu table|never read/);
    expect(plan.state === "published" && plan.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it("the fingerprint changes with the plan and only with it", () => {
    const body = readFixture("cms/seating.reconstructed.html");
    const fp = (b: string) => {
      const p = parseExamSeating({ url: at("/Sys/Student/ExamSeatingPlan/ExamSeats"), body: b });
      return p.state === "published" ? p.fingerprint : null;
    };
    expect(fp(body)).toBe(fp(body.replace("STUDENT NAME", "SOMEONE ELSE")));
    expect(fp(body)).not.toBe(fp(body.replace("A-17", "B-02")));
  });

  it("caps what it stores, however big the page", () => {
    const cells = (n: number, text: string) => Array.from({ length: n }, () => `<td>${text}</td>`).join("");
    const big = `<table><tr><th>A</th></tr><tr>${cells(SEATING_LIMITS.columns + 4, "x".repeat(SEATING_LIMITS.cellChars + 50))}</tr>${"<tr><td>r</td></tr>".repeat(SEATING_LIMITS.rows + 10)}</table>`;
    const body = big + "<table><tr><td>t</td></tr></table>".repeat(SEATING_LIMITS.tables + 5);
    const plan = parseExamSeating({ url: at("/Sys/Student/ExamSeatingPlan/ExamSeats"), body });
    if (plan.state !== "published") throw new Error("expected a plan");
    expect(plan.tables).toHaveLength(SEATING_LIMITS.tables);
    expect(plan.tables[0]!.rows).toHaveLength(SEATING_LIMITS.rows);
    expect(plan.tables[0]!.rows[0]).toHaveLength(SEATING_LIMITS.columns);
    expect(plan.tables[0]!.rows[0]![0]!.length).toBeLessThanOrEqual(SEATING_LIMITS.cellChars);
  });

  it("sent anywhere else without the message: LAYOUT_CHANGED, never a guess", () => {
    expect(() => parseExamSeating({ url: at("/Sys/Student/Dashboard.aspx"), body: "<html><body>Welcome</body></html>" })).toThrowError(PortalError);
  });
});
