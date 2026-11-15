import { describe, expect, it } from "vitest";
import { nextPersonalCheckAt, personalDue, pickFallbackCarrier, planAccountRuns, type PlanAccount } from "../src/index.js";

const NOW = new Date("2026-11-16T10:00:00+05:00");
const MIN = 60_000;

const acc = (userId: string, over: Partial<PlanAccount> = {}): PlanAccount => ({
  userId, isOwner: false, status: "active", surveyLocked: false,
  nextCheckAt: new Date(NOW.getTime() + 60 * MIN), lastCheckedAt: new Date(NOW.getTime() - 60 * MIN),
  lastSignInAt: new Date(NOW.getTime() - 60 * MIN), courseIds: ["dsa", "coal"], crunch: false, ...over,
});

describe("personal check schedule", () => {
  it("is every 2 hours by day and every 4 hours at night (Pakistan time)", () => {
    expect(nextPersonalCheckAt(NOW).getTime() - NOW.getTime()).toBe(120 * MIN);
    const night = new Date("2026-11-16T02:00:00+05:00");
    expect(nextPersonalCheckAt(night).getTime() - night.getTime()).toBe(240 * MIN);
  });

  it("is due on schedule, or every check while a deadline is close", () => {
    expect(personalDue(acc("a"), NOW)).toBe(false);
    expect(personalDue(acc("a", { nextCheckAt: NOW }), NOW)).toBe(true);
    expect(personalDue(acc("a", { crunch: true }), NOW)).toBe(true);
    expect(personalDue(acc("a", { crunch: true, lastCheckedAt: new Date(NOW.getTime() - 10 * MIN) }), NOW)).toBe(false);
    expect(personalDue(acc("a", { crunch: true, lastCheckedAt: null }), NOW)).toBe(true);
  });
});

describe("planAccountRuns", () => {
  it("one account carries a whole section; classmates only sign in when their own check is due", () => {
    const runs = planAccountRuns([acc("owner", { isOwner: true }), acc("ali"), acc("sara", { nextCheckAt: NOW })], NOW);
    expect(runs).toEqual([
      { userId: "owner", carrierFor: ["dsa", "coal"], personal: false },
      { userId: "sara", carrierFor: [], personal: true },
    ]);
  });

  it("a student from another section carries the courses nobody else takes", () => {
    const runs = planAccountRuns([acc("owner", { isOwner: true }), acc("zain", { courseIds: ["dsa", "physics-b"] })], NOW);
    expect(runs.map((r) => [r.userId, r.carrierFor])).toEqual([["owner", ["dsa", "coal"]], ["zain", ["physics-b"]]]);
  });

  it("never signs in a paused account, and survey-locked students don't carry", () => {
    const runs = planAccountRuns(
      [
        acc("owner", { isOwner: true, status: "wrong_password", nextCheckAt: NOW }),
        acc("locked", { surveyLocked: true, nextCheckAt: NOW }),
        acc("ali"),
      ],
      NOW,
    );
    expect(runs).toEqual([
      { userId: "ali", carrierFor: ["dsa", "coal"], personal: false },
      { userId: "locked", carrierFor: [], personal: true },
    ]);
  });

  it("when only survey-locked students take a course, one of them looks each check", () => {
    const runs = planAccountRuns([acc("owner", { isOwner: true, surveyLocked: true }), acc("ali", { courseIds: ["dsa"] })], NOW);
    expect(runs).toEqual([
      { userId: "ali", carrierFor: ["dsa"], personal: false },
      { userId: "owner", carrierFor: ["coal"], personal: false },
    ]);
  });

  it("prefers the most recently working account as carrier", () => {
    const runs = planAccountRuns([acc("old", { lastSignInAt: new Date(NOW.getTime() - 999 * MIN) }), acc("fresh")], NOW);
    expect(runs[0]!.userId).toBe("fresh");
  });

  it("orders personal-only checks oldest first", () => {
    const runs = planAccountRuns(
      [acc("c", { courseIds: [] }), acc("b", { courseIds: [], nextCheckAt: new Date(NOW.getTime() - 5 * MIN) }), acc("a", { courseIds: [], nextCheckAt: new Date(NOW.getTime() - 50 * MIN) })],
      NOW,
    );
    expect(runs.map((r) => r.userId)).toEqual(["a", "b"]);
  });
});

describe("pickFallbackCarrier", () => {
  const all = [acc("owner", { isOwner: true }), acc("ali", { courseIds: ["dsa"] }), acc("sara")];

  it("picks the untried account covering most of what is left", () => {
    expect(pickFallbackCarrier(all, new Set(["dsa", "coal"]), new Set(["owner"]), NOW)).toEqual({ userId: "sara", carrierFor: ["dsa", "coal"], personal: false });
  });

  it("returns null when nobody can help", () => {
    expect(pickFallbackCarrier(all, new Set(["chem"]), new Set(["owner"]), NOW)).toBeNull();
    expect(pickFallbackCarrier(all, new Set(["dsa"]), new Set(["owner", "ali", "sara"]), NOW)).toBeNull();
  });
});
