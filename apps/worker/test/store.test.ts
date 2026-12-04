import { describe, expect, it } from "vitest";
import { pgSafe } from "../src/store.js";

describe("pgSafe", () => {
  it("drops NUL characters anywhere in a value, so one stray byte can't fail a whole check", () => {
    const at = new Date("2026-12-02T14:00:00Z");
    expect(pgSafe({ title: "Single\u0000 Liked List", data: { fileName: "x\u0000.J", list: ["a\u0000", 1, null], at }, n: 7 })).toEqual({
      title: "Single Liked List",
      data: { fileName: "x.J", list: ["a", 1, null], at },
      n: 7,
    });
    expect(pgSafe(null)).toBeNull();
    expect(pgSafe("clean")).toBe("clean");
  });
});
