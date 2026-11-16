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

  it("several alerts: the most urgent first, at most four lines", () => {
    const reminder = { kind: "reminder_3h", payload: { title: "Lab 09", courseTitle: "COAL Lab", deadline: "2026-11-16T07:00:00.000Z" } };
    const n = renderPush([created("A"), created("B"), created("C"), reminder, created("D"), created("E")], opts);
    expect(n.title).toBe("🚨 Due in 2 hours (+5 more)");
    expect(n.body.split("\n")).toHaveLength(5);
    expect(n.body.split("\n")[4]).toBe("…and 2 more");
    expect(n).toMatchObject({ urgency: "high", ttlSeconds: 3 * 3600 });
  });

  it("a tap opens the alert itself; one alert gets the LMS button too", () => {
    const lms = { label: "Submit on LMS", url: "https://lms.bahria.edu.pk/Student/Assignments.php?s=MjAyNjM%3D&oc=MTUxNzQ1" };
    const one = renderPush([{ ...created("Lab 10"), id: "e1", lms }], opts);
    expect(one.url).toBe("/alerts?a=e1");
    expect(one.actions).toEqual([{ action: "lms", title: "Submit on LMS", url: lms.url }]);

    const reminder = { kind: "reminder_3h", id: "e9", lms, payload: { title: "Lab 09", courseTitle: "COAL Lab", deadline: "2026-11-16T07:00:00.000Z" } };
    const many = renderPush([{ ...created("A"), id: "e2", lms }, reminder], opts);
    expect(many.url).toBe("/alerts?a=e9"); // the most urgent one
    expect(many.actions).toEqual([]); // with several alerts a button would be ambiguous

    expect(renderPush([{ ...created("B"), id: "e3", lms: null }], opts).actions).toEqual([]);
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
