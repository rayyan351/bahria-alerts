import { WebPushError } from "web-push";
import { describe, expect, it } from "vitest";
import { classifyPushError } from "../src/notifier/pusher.js";
import { renderPush } from "../src/notifier/render.js";

const opts = { now: new Date("2026-11-16T10:00:00+05:00"), attendanceWarnBelow: 75 };
const created = (title: string, course = "COAL Lab") => ({ kind: "item_created", payload: { itemType: "assignment", title, courseTitle: course, deadline: "2026-11-22T18:55:00.000Z" } });

describe("renderPush", () => {
  it("one alert: label as title, course and details in the body", () => {
    const n = renderPush([created("Lab 10")], opts);
    expect(n.title).toBe("📝 New assignment");
    expect(n.body).toBe("COAL Lab: Lab 10\nDue Sun 22 Nov, 11:55 pm (in 7 days)");
    expect(n).toMatchObject({ url: "/alerts", urgency: "normal", ttlSeconds: 86_400 });
  });

  it("several alerts: the most urgent first; new things of one kind in one course become one line", () => {
    const reminder = { kind: "reminder_3h", payload: { title: "Lab 09", courseTitle: "COAL Lab", deadline: "2026-11-16T07:00:00.000Z" } };
    const n = renderPush([created("A"), created("B"), created("C"), reminder, created("D"), created("E")], opts);
    expect(n.title).toBe("🚨 Due in 2 hours (+5 more)");
    expect(n.body.split("\n")).toEqual(["🚨 COAL Lab: Lab 09", "📝 5 new assignments in COAL Lab: A, B, C, D, E"]);
    expect(n).toMatchObject({ urgency: "high", ttlSeconds: 3 * 3600 });
  });

  it("a check that finds many lecture notes says how many, and which", () => {
    const lecture = (week: number) => ({ kind: "item_created", payload: { itemType: "lecture", title: `Lecture ${week}`, week: String(week), courseTitle: "Civic & Community Engagement" } });
    const n = renderPush([9, 10, 11, 12, 13, 14, 15, 16].map(lecture), opts);
    expect(n.title).toBe("📚 8 new lecture notes");
    expect(n.body).toBe("Civic & Community Engagement: Lecture 9, Lecture 10, Lecture 11, Lecture 12, Lecture 13, Lecture 14, Lecture 15, Lecture 16");
    // Different courses stay apart, at most four lines.
    const many = renderPush(["A", "B", "C", "D", "E"].map((c) => created(`Lab in ${c}`, `Course ${c}`)), opts);
    expect(many.title).toBe("📝 New assignment (+4 more)");
    expect(many.body.split("\n")).toHaveLength(5);
    expect(many.body.split("\n")[4]).toBe("…and 1 more");
  });

  it("an attendance mark is sent as high priority, so it shows the moment it's found", () => {
    const marked = { kind: "attendance_marked", payload: { courseCode: "GSC 121", courseTitle: "Linear Algebra", presentDelta: 1, absentDelta: 0 } };
    expect(renderPush([marked], opts)).toMatchObject({ urgency: "high", ttlSeconds: 86_400 });
    expect(renderPush([marked, created("A")], opts).urgency).toBe("high");
  });

  it("a tap opens the alert itself (the most urgent one when there are several)", () => {
    expect(renderPush([{ ...created("Lab 10"), id: "e1" }], opts).url).toBe("/alerts?a=e1");
    const reminder = { kind: "reminder_3h", id: "e9", payload: { title: "Lab 09", courseTitle: "COAL Lab", deadline: "2026-11-16T07:00:00.000Z" } };
    expect(renderPush([{ ...created("A"), id: "e2" }, reminder], opts).url).toBe("/alerts?a=e9");
  });

  it("keeps the payload small however long the teacher's title is", () => {
    const n = renderPush([created("x".repeat(5000))], opts);
    expect(Buffer.byteLength(JSON.stringify(n))).toBeLessThan(1500);
  });
});

describe("classifyPushError", () => {
  const err = (status: number) => new WebPushError("x", status, {}, "", "https://push.example/1");

  it("404 and 410 mean the device is gone", () => {
    expect(classifyPushError(err(404)).kind).toBe("gone");
    expect(classifyPushError(err(410)).kind).toBe("gone");
  });

  it("429, 5xx and network errors are worth retrying", () => {
    expect(classifyPushError(err(429)).kind).toBe("retry");
    expect(classifyPushError(err(503)).kind).toBe("retry");
    expect(classifyPushError(new Error("ECONNRESET")).kind).toBe("retry");
  });

  it("other 4xx means our request is wrong", () => {
    expect(classifyPushError(err(403)).kind).toBe("rejected");
    expect(classifyPushError(err(413)).kind).toBe("rejected");
  });
});
