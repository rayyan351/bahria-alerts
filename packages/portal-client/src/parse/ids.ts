/**
 * The LMS identifies semesters and course offerings with base64-encoded numbers in the URL:
 *   s=MjAyNjM%3D  -> "20263"  -> Fall 2026
 *   oc=MTUxNzQ1   -> "151745"
 */

export type Term = "Spring" | "Summer" | "Fall";

export interface Semester {
  /** Numeric code as the LMS uses it, e.g. "20263". */
  code: string;
  year: number;
  term: Term;
  /** Human label, e.g. "Fall-2026". */
  label: string;
}

const TERM_BY_DIGIT: Record<string, Term> = { "1": "Spring", "2": "Summer", "3": "Fall" };

export function decodeLmsId(encoded: string): string | null {
  try {
    const value = Buffer.from(decodeURIComponent(encoded), "base64").toString("utf8");
    return /^\d+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function encodeLmsId(numeric: string): string {
  return Buffer.from(numeric, "utf8").toString("base64");
}

export function parseSemesterCode(code: string): Semester | null {
  const m = code.match(/^(\d{4})([123])$/);
  if (!m) return null;
  const year = Number(m[1]);
  const term = TERM_BY_DIGIT[m[2]!]!;
  return { code, year, term, label: `${term}-${year}` };
}

/**
 * Download links look like `Download.php?k=<base64>`, where the decoded value is
 * "<student id>,<today's date>,<type>,<n>,<file name>,<path>". The key changes daily and
 * contains the viewer's student id, so it must NEVER be stored or shared.
 * We only extract the file name, which is stable and identifies the uploaded file.
 */
export function fileNameFromDownloadHref(href: string | undefined): string | null {
  if (!href) return null;
  const match = href.match(/[?&]k=([^&]+)/);
  if (!match) return null;
  try {
    const decoded = Buffer.from(decodeURIComponent(match[1]!), "base64").toString("utf8");
    const parts = decoded.split(",");
    const fileName = parts[4]?.trim();
    return fileName && /\.[a-z0-9]{1,6}$/i.test(fileName) ? fileName : null;
  } catch {
    return null;
  }
}
