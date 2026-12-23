import type { PersonalEvent } from "./personal.js";

/*
 * Community service hours (CMS → Exams → Community Services). Personal: events go only to the
 * student. Pure: no I/O, no clock.
 */

export interface CommunityActivity {
  semester: string;
  organization: string;
  jobTitle: string | null;
  /** "2026-12-03", or null when the CMS shows no date. */
  completedOn: string | null;
  hours: number;
}

/** One activity's identity: the CMS has no id, so its semester, organisation and date. */
export const activityKey = (a: Pick<CommunityActivity, "semester" | "organization" | "completedOn">) =>
  `${a.semester}|${a.organization.replace(/\s+/g, " ").trim().toLowerCase()}|${a.completedOn ?? ""}`;

/**
 * An alert for each newly credited activity, and for an activity whose hours changed.
 * `prev` null = first read: a silent baseline. An activity that disappears sends nothing.
 */
export function diffCommunity(prev: CommunityActivity[] | null, next: CommunityActivity[], totalHours: number): PersonalEvent[] {
  if (!prev) return [];
  const before = new Map(prev.map((a) => [activityKey(a), a]));
  const events: PersonalEvent[] = [];
  for (const a of next) {
    const old = before.get(activityKey(a));
    if (old && old.hours === a.hours) continue;
    events.push({
      kind: "community_hours",
      payload: { semester: a.semester, organization: a.organization, hours: a.hours, previousHours: old?.hours ?? null, totalHours },
    });
  }
  return events;
}
