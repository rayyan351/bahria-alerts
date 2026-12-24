import { describe, expect, it } from "vitest";
import { describeEvent, diffSeating, isScheduled, paperIsOver, papersFromTables, paperTime, type SeatingSnapshot } from "../src/index.js";

const now = new Date("2026-12-24T20:00:00+05:00");
const opts = { now, attendanceWarnBelow: 75 };
const HEADERS = ["Title", "Class", "Date", "Session", "Start Time", "Room", "Row", "Column"];
const row = (title: string, date = "", room = "N/A", seat = ["N/A", "N/A"], time = date ? "02:30 PM" : "") => [title, "BS (XX)-3 (A) Morning", date, date ? "Session - III" : "", time, room, ...seat];
const table = (...rows: string[][]) => [{ caption: "Final-Term, Fall-2026", headers: HEADERS, rows }];
const plan = (...rows: string[][]): SeatingSnapshot => ({ state: "published", fingerprint: JSON.stringify(rows), papers: papersFromTables(table(...rows)) });
const NONE: SeatingSnapshot = { state: "none", fingerprint: null, papers: null };

const LAB = row("DSA Lab");
const COMM = row("Communication Skills", "26/12/2026", "E-205", ["4", "3"]);
const LA = row("Linear Algebra", "29/12/2026", "E-210", ["3", "4"]);
const DSA = row("Data Structures", "01/01/2027", "Q - 309", ["1", "5"]);

describe("reading a plan as papers", () => {
  it("dates are day first, times 12-hour; in date order, undated ones last", () => {
    const papers = papersFromTables(table(LAB, DSA, COMM))!;
    expect(papers.map((p) => [p.title, p.date, p.start, p.room, p.row, p.column])).toEqual([
      ["Communication Skills", "2026-12-26", "14:30", "E-205", "4", "3"],
      ["Data Structures", "2027-01-01", "14:30", "Q - 309", "1", "5"],
      ["DSA Lab", null, null, null, null, null],
    ]);
    expect(papers.map(isScheduled)).toEqual([true, true, false]);
    expect(paperTime(papers[0]!)).toBe("2:30 pm");
  });

  it("noon and midnight", () => {
    const at = (t: string) => paperTime(papersFromTables(table(row("X", "26/12/2026", "E-1", ["1", "1"], t)))![0]!);
    expect([at("12:00 PM"), at("12:05 AM"), at("9:00 AM")]).toEqual(["12:00 pm", "12:05 am", "9:00 am"]);
  });

  it("a plan stored before the extra columns were dropped reads the same", () => {
    const old = [{ caption: "Exam Seating Plan", headers: ["#", ...HEADERS, "Status", "Fee Defaulter", "Surveys"], rows: [["1", ...COMM, "N/A", "No", "Completed"]] }];
    expect(papersFromTables(old)).toEqual(papersFromTables(table(COMM)));
  });

  it("anything unexpected is not guessed at", () => {
    expect(papersFromTables([])).toBeNull();
    expect(papersFromTables([...table(COMM), ...table(LA)])).toBeNull();
    expect(papersFromTables([{ caption: null, headers: ["Course", "Room"], rows: [["X", "Y"]] }])).toBeNull();
    for (const bad of [row("X", "12/26/2026", "E-1"), row("X", "31/02/2026", "E-1"), row("X", "26 Dec", "E-1"), row("X", "26/12/2026", "E-1", ["1", "1"], "14:30"), COMM.slice(1)]) {
      expect(papersFromTables(table(bad))).toBeNull();
    }
  });

  it("a paper is over 3 hours after it starts, or after its day when the time isn't known", () => {
    const [p] = papersFromTables(table(COMM))!;
    expect(paperIsOver(p!, new Date("2026-12-26T17:29:00+05:00"))).toBe(false);
    expect(paperIsOver(p!, new Date("2026-12-26T17:30:00+05:00"))).toBe(true);
    expect(paperIsOver({ ...p!, start: null }, new Date("2026-12-26T23:59:00+05:00"))).toBe(false);
    expect(paperIsOver({ ...p!, date: null }, now)).toBe(false);
  });
});

describe("seating plan alerts", () => {
  const line = (prev: SeatingSnapshot | null, next: SeatingSnapshot, at = now) => {
    const found = diffSeating(prev, next, at);
    expect(found.length).toBeLessThanOrEqual(1);
    return found[0] ? describeEvent(found[0], opts) : null;
  };

  it("a new plan: counts papers (not labs without one) and says when the first is", () => {
    expect(line(NONE, plan(LAB, COMM, LA))).toMatchObject({
      label: "Exam seating plan is out", glyph: "seat", headline: "Your rooms and seats for 2 papers",
      detail: "First: Communication Skills, Sat 26 Dec, 2:30 pm, room E-205, row 4, column 3.",
    });
  });

  it("says so when some rooms aren't there yet", () => {
    expect(line(NONE, plan(COMM, row("Linear Algebra", "29/12/2026")))!.headline).toBe("2 papers, rooms for 1 so far");
    expect(line(NONE, plan(row("Linear Algebra", "29/12/2026")))!.headline).toBe("1 paper, no rooms yet");
  });

  it("a room that is filled in later, or moved: which paper, and where now", () => {
    expect(line(plan(COMM, row("Linear Algebra", "29/12/2026")), plan(COMM, LA))).toMatchObject({
      label: "Exam seating plan changed", headline: "Linear Algebra", detail: "Now: Tue 29 Dec, 2:30 pm, room E-210, row 3, column 4.",
    });
  });

  it("several at once are listed, and a dropped paper counts", () => {
    const moved = [COMM, LA, DSA].map((r) => [...r.slice(0, 5), "H-1", "1", "1"]);
    expect(line(plan(COMM, LA, DSA, row("Civics", "28/12/2026", "E-307")), plan(...moved))!.headline).toBe("4 papers changed: Communication Skills, Linear Algebra, Data Structures and 1 more");
    expect(line(plan(COMM, LA), plan(COMM))).toMatchObject({ headline: "Linear Algebra", detail: "Now: no longer on your plan." });
  });

  it("silent when nothing about a coming paper changed", () => {
    expect(line(plan(COMM, LA), { ...plan(LA, COMM, LAB), fingerprint: "other" })).toBeNull();
    const later = new Date("2026-12-27T10:00:00+05:00");
    expect(line(plan(COMM, LA), plan([...COMM.slice(0, 5), "H-9", "9", "9"], LA), later)).toBeNull(); // already sat
    expect(line(plan(COMM, LA), plan(LA), later)).toBeNull();
  });

  it("silent on the first read and when a plan is taken down", () => {
    expect(line(null, plan(COMM))).toBeNull();
    expect(line(plan(COMM), NONE)).toBeNull();
  });

  it("a plan in an unknown layout is compared as a whole and still gets a useful line", () => {
    const odd = (fingerprint: string): SeatingSnapshot => ({ state: "published", fingerprint, papers: null });
    expect(line(NONE, odd("a"))).toMatchObject({ headline: "Your exam rooms and seats", detail: "Open it in Bahria Alerts to see or save it." });
    expect(line(odd("a"), odd("a"))).toBeNull();
    expect(line(odd("a"), odd("b"))).toMatchObject({ label: "Exam seating plan changed" });
  });

  it("alerts stored before 24 Dec 2026 still read well", () => {
    expect(describeEvent({ kind: "seating_plan", payload: { updated: false, exams: 9 } }, opts).headline).toBe("Your rooms and seats for 9 papers");
  });
});
