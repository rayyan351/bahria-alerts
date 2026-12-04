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

  it("never reads a file name out of the opaque tokens the LMS has used since 17 Nov 2026", () => {
    // Random bytes that happen to end in ".J" after the 4th comma, with a NUL inside: the shape that
    // once produced a junk "file name", a false alert and a failed check.
    const junk = Buffer.concat([Buffer.from([0x27, 0x3a, 0x45, 0x1e, 0xff, 0x00]), Buffer.from(",a,b,c,\u0000ÿx.J,p", "latin1")]);
    expect(fileNameFromDownloadHref(`Download.php?k=${encodeURIComponent(junk.toString("base64"))}`)).toBeNull();
    // Base64url tokens (the live format) and anything else not shaped like the old key.
    expect(fileNameFromDownloadHref(`Download.php?k=A${"x-_9".repeat(21)}`)).toBeNull();
    const notAStudent = Buffer.from("abc,2026-11-15,Assignment,0,notes.pdf,lms").toString("base64");
    expect(fileNameFromDownloadHref(`Download.php?k=${encodeURIComponent(notAStudent)}`)).toBeNull();
  });

  it("never returns text with control characters, for any random key", () => {
    for (let i = 0; i < 20_000; i++) {
      const bytes = Buffer.from(Array.from({ length: 64 }, () => Math.floor(Math.random() * 256)));
      // Plant the old shape's commas and an extension so only the strict checks stand in the way.
      bytes.write("1,2,3,4,", 0, "latin1");
      bytes.write(".pdf,x", 40, "latin1");
      expect(fileNameFromDownloadHref(`Download.php?k=${encodeURIComponent(bytes.toString("base64"))}`) ?? "").toMatch(/^[^\p{Cc}�]*$/u);
    }
  });
});
