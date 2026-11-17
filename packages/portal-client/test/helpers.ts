import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A fake student id used in every generated download key. Real keys contain the viewer's id. */
export const FAKE_STUDENT_ID = "999999";

/** Builds a download key the way the LMS does: base64("<student id>,<date>,<type>,0,<file>,<path>"). */
export const fakeDownloadKey = (fileName: string) =>
  encodeURIComponent(
    Buffer.from(`${FAKE_STUDENT_ID},2026-11-15,Assignment,0,${fileName},lms.bahria.edu.pk/Student/Download`).toString("base64"),
  );

const expandKeys = (html: string) => html.replace(/\{\{K:([^}]+)\}\}/g, (_, file: string) => fakeDownloadKey(file));

export const readFixture = (relativePath: string) => readFileSync(path.join(fixturesDir, relativePath), "utf8");

/** An LMS content page: the real page shell (semester + course dropdowns) around a fixture table. */
export function lmsPage(tableFixture: string): string {
  const shell = readFixture("lms/_page.html");
  return expandKeys(shell.replace("{{TABLE}}", readFixture(`lms/${tableFixture}`)));
}

/**
 * The same page as the LMS has served it since 17 Nov 2026: every dropdown value and download key
 * is an opaque token (made up here, deterministic), so ids and file names can't be read from them.
 */
export function lmsPageOpaque(tableFixture: string): string {
  let n = 0;
  const token = () => `A${Buffer.from(`opaque-token-${(n += 1)}-made-up-for-tests-only`).toString("base64url")}`;
  return lmsPage(tableFixture)
    .replace(/(<option value=")([^"]+)(")/g, (_, a: string, _v: string, b: string) => `${a}${token()}${b}`)
    .replace(/Download\.php\?k=[^"]+/g, () => `Download.php?k=${token()}`);
}

export function cmsLoginPage(alert = ""): string {
  return readFixture("cms/login.html").replace("{{ALERT}}", alert);
}
