import { describe, expect, it } from "vitest";
import { parsePortalDate } from "../../src/parse/dates.js";

describe("parsePortalDate", () => {
  it.each([
    ["18 October 2026-12:00 am", "2026-10-18T00:00:00+05:00"], // midnight at the START of the 18th
    ["21 October 2026-12:30 am", "2026-10-21T00:30:00+05:00"],
    ["8 October 2026-12:00 pm", "2026-10-08T12:00:00+05:00"], // noon
    ["2 October 2026-11:45 pm", "2026-10-02T23:45:00+05:00"],
    ["12 November 2026 - 12:45 pm", "2026-11-12T12:45:00+05:00"], // extended-deadline format
    ["24 September 2026-03:05 pm", "2026-09-24T15:05:00+05:00"],
    ["31 December 2026-12:00 pm", "2026-12-31T12:00:00+05:00"],
    ["16 November 2026", "2026-11-16T00:00:00+05:00"],
    ["  23  November   2026-08:00 PM ", "2026-11-23T20:00:00+05:00"],
  ])("%s -> %s", (input, iso) => {
    expect(parsePortalDate(input)?.iso).toBe(iso);
  });

  it("keeps the raw text, whitespace-normalised", () => {
    expect(parsePortalDate("12 November 2026 -  12:45 pm")?.raw).toBe("12 November 2026 - 12:45 pm");
  });

  it("covers every month", () => {
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    months.forEach((m, i) => {
      expect(parsePortalDate(`1 ${m} 2027-09:00 am`)?.iso).toBe(`2027-${String(i + 1).padStart(2, "0")}-01T09:00:00+05:00`);
    });
  });

  it.each(["", "Deadline Exceeded", "31 February 2026-10:00 am", "18 Octember 2026-10:00 am", "18 October 2026-13:00 pm", "18 October 2026-10:61 am", "2026-10-18"])(
    "rejects %j",
    (input) => {
      expect(parsePortalDate(input)).toBeNull();
    },
  );

  it("accepts 29 February only in leap years", () => {
    expect(parsePortalDate("29 February 2028-10:00 am")).not.toBeNull();
    expect(parsePortalDate("29 February 2027-10:00 am")).toBeNull();
  });
});
