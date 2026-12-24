import type { PersonalEvent } from "./personal.js";

/*
 * The exam seating plan as papers: when, which room, which seat. Pure: no I/O, no clock.
 *
 * Verified live on 24 Dec 2026 (Fall-2026 finals). One row per registered course: Title, Class, Date
 * (dd/mm/yyyy), Session, Start Time ("02:30 PM"), Room, Row, Column, then Status, Fee Defaulter and
 * Surveys. Labs without a paper have blank dates and "N/A" rooms, and rooms can be filled in days
 * after the dates.
 */

export interface SeatingTableLike {
  caption: string | null;
  headers: string[];
  rows: string[][];
}

export interface ExamPaper {
  title: string;
  /** The class the student sits with, "BS (AI)-3 (A) Morning". */
  className: string | null;
  /** "2026-12-26", or null while the paper has no date. */
  date: string | null;
  /** "14:30" in Pakistan time. */
  start: string | null;
  session: string | null;
  room: string | null;
  row: string | null;
  column: string | null;
}

const COLUMNS = {
  title: "title", className: "class", date: "date", session: "session", start: "start time", room: "room", row: "row", column: "column",
} as const;
const REQUIRED = ["title", "date", "start", "room", "row", "column"] as const;

const filled = (s: string | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" || /^(n\/?a|-+)$/i.test(t) ? null : t;
};

/** "26/12/2026" to "2026-12-26"; undefined when it isn't a real date in that form. */
function readDate(s: string): string | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : undefined;
}

/** "02:30 PM" to "14:30". */
function readTime(s: string): string | undefined {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec(s);
  if (!m) return undefined;
  const h = Number(m[1]);
  if (h < 1 || h > 12 || Number(m[2]) > 59) return undefined;
  return `${String((h % 12) + (m[3]!.toUpperCase() === "P" ? 12 : 0)).padStart(2, "0")}:${m[2]}`;
}

/**
 * The papers in a stored plan, in date order (undated ones last), or null when the tables aren't in
 * the known layout: the caller then shows them as they are, never a guess.
 */
export function papersFromTables(tables: readonly SeatingTableLike[]): ExamPaper[] | null {
  if (tables.length !== 1) return null;
  const { headers, rows } = tables[0]!;
  const names = headers.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, name]) => [k, names.indexOf(name)])) as Record<keyof typeof COLUMNS, number>;
  if (REQUIRED.some((k) => at[k] < 0)) return null;

  const papers: ExamPaper[] = [];
  for (const r of rows) {
    const cell = (k: keyof typeof COLUMNS) => (at[k] < 0 ? null : filled(r[at[k]]));
    const title = cell("title");
    const [date, start] = [cell("date"), cell("start")];
    const [isoDate, time] = [date === null ? null : readDate(date), start === null ? null : readTime(start)];
    if (!title || r.length !== headers.length || isoDate === undefined || time === undefined) return null;
    papers.push({
      title, className: cell("className"), date: isoDate, start: time, session: cell("session"), room: cell("room"), row: cell("row"), column: cell("column"),
    });
  }
  const order = (p: ExamPaper) => `${p.date ?? "9999"} ${p.start ?? "99"}`;
  return papers.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
}

/** A paper the student will sit: it has a date or a room. Labs without a paper have neither. */
export const isScheduled = (p: ExamPaper): boolean => p.date !== null || p.room !== null;

/** When the paper starts (or the start of its day, while the time isn't known). */
export const paperStartsAt = (p: ExamPaper): Date | null => (p.date ? new Date(`${p.date}T${p.start ?? "00:00"}:00+05:00`) : null);

/** The CMS doesn't say how long a paper is: 3 hours is the longest usual one, so it counts as over after that. */
const PAPER_MS = 3 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
export function paperIsOver(p: ExamPaper, now: Date): boolean {
  const at = paperStartsAt(p);
  return at !== null && at.getTime() + (p.start ? PAPER_MS : DAY_MS) <= now.getTime();
}

/** "2:30 pm" */
export function paperTime(p: ExamPaper): string | null {
  if (!p.start) return null;
  const h = Number(p.start.slice(0, 2));
  return `${h % 12 || 12}:${p.start.slice(3)} ${h < 12 ? "am" : "pm"}`;
}

/** "Sat 26 Dec" */
export function paperDay(p: ExamPaper): string | null {
  if (!p.date) return null;
  const d = new Date(`${p.date}T00:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return `${part({ weekday: "short" })} ${d.getUTCDate()} ${part({ month: "short" })}`;
}

/** "row 4, column 3" */
export const paperSeat = (p: ExamPaper): string | null =>
  [p.row ? `row ${p.row}` : null, p.column ? `column ${p.column}` : null].filter(Boolean).join(", ") || null;

/** "Sat 26 Dec, 2:30 pm, room E-205, row 4, column 3" */
const paperLine = (p: ExamPaper): string =>
  [paperDay(p) ?? "no date yet", paperTime(p), p.room ? `room ${p.room}` : "no room yet", paperSeat(p)].filter(Boolean).join(", ");

export type SeatingState = "none" | "published";

/** What is known about a student's seating plan. */
export interface SeatingSnapshot {
  state: SeatingState;
  /** Hash of the page's tables: only compared when either plan couldn't be read as papers. */
  fingerprint: string | null;
  /** Null when the plan isn't in the known layout. */
  papers: ExamPaper[] | null;
}

const placeOf = (p: ExamPaper) => JSON.stringify([p.date, p.start, p.session, p.room, p.row, p.column]);

/** Papers still to come whose time, room or seat is new or different; dropped ones are listed by title. */
function changedPapers(prev: ExamPaper[], next: ExamPaper[], now: Date): { title: string; line: string }[] {
  const keyed = (list: ExamPaper[]) => {
    const seen = new Map<string, number>();
    return new Map(
      list.filter(isScheduled).map((p) => {
        const n = (seen.get(p.title) ?? 0) + 1;
        seen.set(p.title, n);
        return [`${p.title}#${n}`, p] as const;
      }),
    );
  };
  const [before, after] = [keyed(prev), keyed(next)];
  const changed = [...after].filter(([k, p]) => !paperIsOver(p, now) && (!before.has(k) || placeOf(before.get(k)!) !== placeOf(p)));
  const dropped = [...before].filter(([k, p]) => !after.has(k) && !paperIsOver(p, now));
  return [...changed.map(([, p]) => ({ title: p.title, line: paperLine(p) })), ...dropped.map(([, p]) => ({ title: p.title, line: "no longer on your plan" }))];
}

/**
 * An alert when a seating plan appears, and again when a paper still to come changes. A plan being
 * taken down sends nothing. `prev` null = never read before: a silent baseline, the plan is still
 * shown in the app.
 */
export function diffSeating(prev: SeatingSnapshot | null, next: SeatingSnapshot, now: Date): PersonalEvent[] {
  if (!prev || next.state !== "published") return [];
  const updated = prev.state === "published";
  const papers = (next.papers ?? []).filter(isScheduled);
  const payload: Record<string, unknown> = { updated, exams: papers.length, rooms: papers.filter((p) => p.room).length };

  if (!updated) {
    const first = papers.find((p) => !paperIsOver(p, now));
    if (first) payload.first = `${first.title}, ${paperLine(first)}`;
  } else if (prev.papers && next.papers) {
    const changes = changedPapers(prev.papers, next.papers, now);
    if (changes.length === 0) return [];
    payload.changes = changes;
  } else if (prev.fingerprint === next.fingerprint) {
    return [];
  }
  return [{ kind: "seating_plan", payload }];
}
