import { describe, expect, it } from "vitest";
import { nextDelayMs } from "../src/schedule.js";

const MIN = 60_000;
const mid = () => 0.5; // no jitter

describe("nextDelayMs", () => {
  it("30 minutes during the Pakistan day", () => {
    expect(nextDelayMs(new Date("2026-11-15T10:00:00+05:00"), mid)).toBe(30 * MIN);
    expect(nextDelayMs(new Date("2026-11-15T22:59:00+05:00"), mid)).toBe(30 * MIN);
  });
  it("2 hours overnight", () => {
    expect(nextDelayMs(new Date("2026-11-15T23:00:00+05:00"), mid)).toBe(120 * MIN);
    expect(nextDelayMs(new Date("2026-11-15T03:00:00+05:00"), mid)).toBe(120 * MIN);
  });
  it("jitter stays within 3 minutes", () => {
    expect(nextDelayMs(new Date("2026-11-15T10:00:00+05:00"), () => 0)).toBe(27 * MIN);
    expect(nextDelayMs(new Date("2026-11-15T10:00:00+05:00"), () => 1)).toBe(33 * MIN);
  });
});
