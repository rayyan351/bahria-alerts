import { createHash } from "node:crypto";
import { load, type CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { PortalError } from "../errors.js";
import type { PageResponse } from "../http/session.js";
import { cleanText } from "../parse/table.js";

/*
 * The CMS "Exam Seating Plan" page (/Sys/Student/ExamSeatingPlan/ExamSeats, under Exams).
 *
 * Verified live on 4 Dec 2026 with no plan published: the CMS redirects to the dashboard, which shows
 * "Error! No exam seating plan record found."
 *
 * UNVERIFIED: what a published plan looks like. Until one has been seen, every table on the page is
 * read generically (caption, headers, cells) and shown to the student as plain text, so they can see
 * their plan anyway. The profile table (name, father's name) is left out. Replace this with a strict
 * parser once a real plan is captured (see CLAUDE.md).
 */

/** The dashboard's message when the student has no seating plan. */
const NONE = /No exam seating plan record found/i;
const PAGE_PATH = "/sys/student/examseatingplan/";

/** Bounds on what is stored, whatever the page holds. */
export const SEATING_LIMITS = { tables: 12, rows: 120, columns: 16, cellChars: 200 } as const;

export interface SeatingTable {
  caption: string | null;
  headers: string[];
  rows: string[][];
}

export type CmsExamSeating =
  | { state: "none" }
  | {
      state: "published";
      tables: SeatingTable[];
      /** Changes whenever the plan's content changes, so an updated plan can be announced. */
      fingerprint: string;
    };

const clip = (s: string) => (s.length > SEATING_LIMITS.cellChars ? `${s.slice(0, SEATING_LIMITS.cellChars - 1)}…` : s);
const isProfileTable = ($: CheerioAPI, t: Element) =>
  /student information/i.test($(t).children("caption").text()) || $(t).find("th").toArray().some((th) => /father/i.test($(th).text()));

function readTables($: CheerioAPI): SeatingTable[] {
  return $("table")
    .toArray()
    .filter((t) => !isProfileTable($, t) && $(t).parents("table").length === 0)
    .slice(0, SEATING_LIMITS.tables)
    .map((t) => {
      const table = $(t);
      const trs = table.find("tr").toArray();
      const headerRow = trs.find((tr) => $(tr).children("th").length > 0 && $(tr).children("td").length === 0);
      const headers = headerRow
        ? $(headerRow).children("th").toArray().slice(0, SEATING_LIMITS.columns).map((th) => clip(cleanText($(th).text())))
        : [];
      const rows = trs
        .filter((tr) => tr !== headerRow && $(tr).children("td").length > 0)
        .slice(0, SEATING_LIMITS.rows)
        .map((tr) => $(tr).children("th, td").toArray().slice(0, SEATING_LIMITS.columns).map((c) => clip(cleanText($(c).text()))))
        .filter((cells) => cells.some((c) => c.length > 0));
      return { caption: clip(cleanText(table.children("caption").first().text())) || null, headers, rows };
    })
    .filter((t) => t.rows.length > 0);
}

export function parseExamSeating(res: Pick<PageResponse, "url" | "body">): CmsExamSeating {
  const landedOn = new URL(res.url).pathname.toLowerCase();
  const $ = load(res.body);
  $("script, style, noscript, template").remove();
  const alerts = cleanText($(".alert").text());

  if (NONE.test(alerts) || NONE.test(cleanText($("body").text()))) return { state: "none" };
  // Sent somewhere else without the "no plan" message: we don't know what that means, so say so.
  if (!landedOn.startsWith(PAGE_PATH)) {
    throw new PortalError("LAYOUT_CHANGED", "The seating plan page sent us elsewhere", { page: "cms-exam-seating", landedOn });
  }

  $("header, nav, aside, footer, #sideBar, #header, #footer").remove();
  const tables = readTables($);
  // No table at all: still a plan (the page is there), shown as "open it on the CMS". Its text tells changes apart.
  const basis = tables.length > 0 ? JSON.stringify(tables) : cleanText($("body").text());
  const fingerprint = createHash("sha256").update(basis).digest("hex").slice(0, 32);
  return { state: "published", tables, fingerprint };
}
