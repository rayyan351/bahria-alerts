import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { PortalError } from "../errors.js";

export const cleanText = (s: string) => s.replace(/\s+/g, " ").trim();

export interface ParsedTable {
  headers: string[];
  /** Data rows only (header row excluded). Empty-state rows are already removed. */
  rows: Cheerio<Element>[];
  /** The message from a single "nothing here yet" row, if that's all the table had. */
  emptyMessage: string | null;
}

/**
 * Reads a portal table and checks its headers against what the parser expects.
 * Headers are compared after normalising whitespace and case, so cosmetic changes pass
 * but a renamed, added or removed column raises LAYOUT_CHANGED.
 */
export function readTable(
  $: CheerioAPI,
  table: Cheerio<AnyNode>,
  expectedHeaders: readonly string[],
  page: string,
): ParsedTable {
  if (table.length === 0) {
    throw new PortalError("LAYOUT_CHANGED", `No table found on ${page}`, { page });
  }

  const allRows = table.find("tr").toArray();
  const headerRowIndex = allRows.findIndex((tr) => $(tr).find("th").length > 0);
  if (headerRowIndex === -1) {
    throw new PortalError("LAYOUT_CHANGED", `No header row on ${page}`, { page });
  }

  const headers = $(allRows[headerRowIndex])
    .find("th")
    .toArray()
    .map((th) => cleanText($(th).text()));

  const normalise = (h: string) => cleanText(h).toLowerCase();
  const same =
    headers.length === expectedHeaders.length && headers.every((h, i) => normalise(h) === normalise(expectedHeaders[i]!));
  if (!same) {
    throw new PortalError("LAYOUT_CHANGED", `Unexpected columns on ${page}`, { page, expected: expectedHeaders, actual: headers });
  }

  const dataRows = allRows.slice(headerRowIndex + 1).map((tr) => $(tr));

  // Empty / placeholder states are a single cell spanning several columns.
  const isPlaceholder = (row: Cheerio<Element>) => {
    const cells = row.find("td");
    return cells.length === 1 && Number(cells.attr("colspan") ?? "1") > 1;
  };
  if (dataRows.length === 1 && isPlaceholder(dataRows[0]!)) {
    return { headers, rows: [], emptyMessage: cleanText(dataRows[0]!.text()) };
  }

  const rows = dataRows.filter((row) => row.find("td").length > 0 && !isPlaceholder(row));
  for (const row of rows) {
    const count = row.find("td").length;
    if (count !== headers.length) {
      throw new PortalError("LAYOUT_CHANGED", `Row has ${count} cells, expected ${headers.length} on ${page}`, { page });
    }
  }
  return { headers, rows, emptyMessage: null };
}

/** Returns the n-th <td> of a row. */
export const cell = ($: CheerioAPI, row: Cheerio<Element>, index: number) => $(row.find("td").get(index));
