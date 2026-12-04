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

/** "Fall-2026" -> the semester with code "20263". The LMS dropdown label, since its ids became opaque (17 Nov 2026). */
export function semesterFromLabel(label: string): Semester | null {
  const m = label.trim().match(/^(Spring|Summer|Fall)\s*-\s*(\d{4})$/i);
  if (!m) return null;
  const digit = Object.entries(TERM_BY_DIGIT).find(([, t]) => t.toLowerCase() === m[1]!.toLowerCase())?.[0];
  return digit ? parseSemesterCode(`${m[2]}${digit}`) : null;
}

export function parseSemesterCode(code: string): Semester | null {
  const m = code.match(/^(\d{4})([123])$/);
  if (!m) return null;
  const year = Number(m[1]);
  const term = TERM_BY_DIGIT[m[2]!]!;
  return { code, year, term, label: `${term}-${year}` };
}

/** Printable text only: no control characters (U+0000 breaks Postgres) and no U+FFFD from invalid UTF-8. */
const PRINTABLE = /^[^\p{Cc}\p{Cs}�]*$/u;
const STANDARD_BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Until 17 Nov 2026, download links were `Download.php?k=<base64>`, decoding to
 * "<student id>,<today's date>,<type>,<n>,<file name>,<path>". The key contains the viewer's student
 * id, so it must NEVER be stored or shared: only the file name is kept.
 *
 * Since then the key is an opaque token that names no file, and decoding it gives random bytes. Those
 * must never pass for a file name (a stray ".J" at the end once did: false "file updated" alerts, and a
 * NUL byte that stopped a check), so a key counts only if it decodes to exactly the old shape.
 */
export function fileNameFromDownloadHref(href: string | undefined): string | null {
  if (!href) return null;
  const match = href.match(/[?&]k=([^&]+)/);
  if (!match) return null;
  try {
    const key = decodeURIComponent(match[1]!);
    if (!STANDARD_BASE64.test(key)) return null;
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(key, "base64"));
    if (!PRINTABLE.test(decoded)) return null;
    const parts = decoded.split(",");
    if (parts.length < 6 || !/^\d+$/.test(parts[0]!.trim())) return null;
    const fileName = parts[4]!.trim();
    return fileName.length <= 255 && /\.[a-z0-9]{1,6}$/i.test(fileName) ? fileName : null;
  } catch {
    return null;
  }
}
