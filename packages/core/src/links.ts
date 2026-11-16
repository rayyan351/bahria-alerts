import type { LmsCoursePage } from "@bahria-alerts/portal-client";

/*
 * Which LMS page an alert is about, so the app and notifications can offer a one-tap way there.
 * Shared by the web app (buttons on alerts) and the worker (the button inside a notification).
 */

/**
 * The course page that holds the thing an alert is about, or null when there is none to open
 * (removed items, attendance, results, account notices). `itemType` comes from the stored item
 * or the event payload; reminders and deadline changes are always about assignments.
 */
export function lmsPageFor(kind: string, itemType: string | null | undefined): LmsCoursePage | null {
  if (kind === "item_removed") return null;
  switch (itemType) {
    case "assignment":
      return "assignments";
    case "quiz":
      return "quizzes";
    case "lecture":
      return "lectureNotes";
    case "announcement":
      return null;
  }
  if (kind === "reminder_24h" || kind === "reminder_3h" || kind === "deadline_changed") return "assignments";
  if (kind === "files_added") return "lectureNotes";
  return null;
}

/** What the button says. "Submit" only while an assignment is still open and not yet submitted. */
export function lmsButtonLabel(page: LmsCoursePage, opts: { kind: string; submitted: boolean; deadline: Date | null; now: Date }): string {
  if (page === "lectureNotes") return "Open lecture notes";
  if (page === "quizzes") return "Open quiz on LMS";
  if (opts.kind === "solution_released") return "See the solution";
  const open = !opts.deadline || opts.deadline > opts.now;
  return open && !opts.submitted ? "Submit on LMS" : "Open on LMS";
}
