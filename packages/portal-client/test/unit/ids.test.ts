import { describe, expect, it } from "vitest";
import { decodeLmsId, encodeLmsId, fileNameFromDownloadHref, parseSemesterCode } from "../../src/parse/ids.js";
import { fakeDownloadKey } from "../helpers.js";

describe("LMS ids", () => {
  it("decodes URL-encoded base64 semester and course ids", () => {
    expect(decodeLmsId("MjAyNjM%3D")).toBe("20263");
    expect(decodeLmsId("MjAyNjM=")).toBe("20263");
    expect(decodeLmsId("MTUxNzQ1")).toBe("151745");
  });

  it("rejects values that don't decode to a number", () => {
    expect(decodeLmsId("")).toBeNull();
    expect(decodeLmsId("aGVsbG8=")).toBeNull(); // "hello"
  });

  it("round-trips", () => {
    expect(decodeLmsId(encodeLmsId("151745"))).toBe("151745");
  });

  it.each([
    ["20263", "Fall", 2026, "Fall-2026"],
    ["20262", "Summer", 2026, "Summer-2026"],
    ["20251", "Spring", 2025, "Spring-2025"],
  ])("semester %s", (code, term, year, label) => {
    expect(parseSemesterCode(code)).toEqual({ code, term, year, label });
  });

  it("rejects unknown terms", () => {
    expect(parseSemesterCode("20264")).toBeNull();
    expect(parseSemesterCode("2026")).toBeNull();
  });
});

describe("fileNameFromDownloadHref", () => {
  it("extracts the file name and nothing else", () => {
    const href = `Download.php?k=${fakeDownloadKey("Lab-01-Assignment-1-PAI-30092026-063816pm.docx")}`;
    expect(fileNameFromDownloadHref(href)).toBe("Lab-01-Assignment-1-PAI-30092026-063816pm.docx");
  });

  it("returns null for missing or malformed keys", () => {
    expect(fileNameFromDownloadHref(undefined)).toBeNull();
    expect(fileNameFromDownloadHref("Download.php")).toBeNull();
    expect(fileNameFromDownloadHref("Download.php?k=%%%")).toBeNull();
    expect(fileNameFromDownloadHref(`Download.php?k=${encodeURIComponent(btoa("1,2,3"))}`)).toBeNull();
  });
});
