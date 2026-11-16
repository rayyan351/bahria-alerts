import { describe, expect, it } from "vitest";
import { extractHiddenFields, extractLoginError, isCmsLoginPage } from "../../src/cms/login.js";
import { parseAttendance, parseResults } from "../../src/cms/parsers.js";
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

describe("parseResults (reconstructed fixture)", () => {
  const rows = parseResults(readFixture("cms/results.reconstructed.html"));

  it("reads every semester table and skips the profile table", () => {
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.tableIndex)).toEqual([0, 1, 1]);
    expect(JSON.stringify(rows)).not.toContain("STUDENT NAME");
  });

  it("treats N/A as not posted", () => {
    expect(rows[1]).toMatchObject({ courseCode: "AIL 202", grade: null, gradePoints: null });
    expect(rows[2]).toMatchObject({ courseCode: "CSC 221", grade: "A-", gradePoints: 3.67 });
  });
});
