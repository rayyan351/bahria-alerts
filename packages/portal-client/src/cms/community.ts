import { load } from "cheerio";
import { PortalError } from "../errors.js";
import { parsePortalDate } from "../parse/dates.js";
import { cell, cleanText, readTable } from "../parse/table.js";

/*
 * The CMS "Community Services" page (/Sys/Student/Exams/CommunityServices.aspx, under Exams; verified
 * live on 23 Dec 2026): one grid, caption "Community Service Program", a row per credited activity and
 * a footer row with the total hours.
 *
 * UNVERIFIED: the page of a student with no credited activity yet. ASP.NET grids then either leave
 * the table out or show one "no record" row; both read as "nothing credited yet".
 */

export const COMMUNITY_HEADERS = ["Semester", "Organization", "Job Title", "Completed Date", "Hours"] as const;

export interface CmsCommunityService {
  semester: string;
  organization: string;
  /** "N/A" on the portal becomes null. */
  jobTitle: string | null;
  /** "2026-12-03" for "Thursday, 3 December 2026"; null when the portal shows none. */
  completedOn: string | null;
  hours: number;
}

export interface CmsCommunityServices {
  activities: CmsCommunityService[];
  /** The footer total, or the sum of the rows when there is no footer. */
  totalHours: number;
}

const NO_RECORD = /Error!\s*No Record Found/i;

const hoursOf = (s: string) => {
  const n = Number.parseFloat(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : null;
};

export function parseCommunityServices(html: string): CmsCommunityServices {
  const $ = load(html);
  const table = $("#BodyPH_gvCommunityServices");
  if (table.length === 0) {
    if (/Community Services/i.test(cleanText($("#pageTitle_h1, h1").first().text()))) return { activities: [], totalHours: 0 };
    // Verified live 23 Dec 2026: with no activities, the CMS redirects to the dashboard and shows this.
    if (NO_RECORD.test(cleanText($(".alert").text()))) return { activities: [], totalHours: 0 };
    throw new PortalError("LAYOUT_CHANGED", "This is not the community services page", { page: "cms-community-services" });
  }

  const { rows } = readTable($, table, COMMUNITY_HEADERS, "cms-community-services");
  const activities = rows
    .filter((row) => row.parents("tfoot").length === 0)
    .map((row) => {
      const hours = hoursOf(cleanText(cell($, row, 4).text()));
      if (hours === null) throw new PortalError("LAYOUT_CHANGED", "A community service row has no hours", { page: "cms-community-services" });
      const job = cleanText(cell($, row, 2).text());
      const date = parsePortalDate(cleanText(cell($, row, 3).text()).replace(/^[A-Za-z]+,\s*/, ""));
      return {
        semester: cleanText(cell($, row, 0).text()),
        organization: cleanText(cell($, row, 1).text()),
        jobTitle: job && !/^n\/?a$/i.test(job) ? job : null,
        completedOn: date ? date.iso.slice(0, 10) : null,
        hours,
      };
    });

  const footer = hoursOf(cleanText(table.find("tfoot td").last().text()));
  const sum = activities.reduce((n, a) => n + a.hours, 0);
  return { activities, totalHours: footer ?? sum };
}
