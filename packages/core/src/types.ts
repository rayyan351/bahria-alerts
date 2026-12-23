export type ItemType = "assignment" | "lecture" | "quiz" | "announcement";

export type EventKind =
  | "item_created"
  | "deadline_changed"
  | "file_changed"
  | "solution_released"
  | "files_added"
  | "item_removed"
  | "reminder_24h"
  | "reminder_3h"
  | "attendance_marked"
  | "result_posted"
  | "gpa_posted"
  | "seating_plan"
  | "survey_lock"
  | "surveys_filled"
  | "survey_needs_you"
  | "community_hours"
  | "account_paused";

/** Who may receive an event. "personal" events hold one student's own data and go only to them. */
export type Audience = "class" | "personal";

/** An item as just read from the LMS, reduced to what the whole class shares. */
export interface ObservedItem {
  type: ItemType;
  /** Stable identity within a course and type. */
  key: string;
  title: string;
  /** Assignment/quiz number or lecture week. Lets us recognise an item whose title was edited. */
  matchHint: string | null;
  /** The deadline that applies now. */
  deadlineAt: Date | null;
  /** Type-specific shared fields. Must never contain personal data. */
  data: Record<string, unknown>;
  /** Personal to the account that read the page: did THEY submit it. Stored per student, never class-wide. */
  viewerSubmitted: boolean | null;
}

/** An item as we last saved it. */
export interface StoredItem {
  id: string;
  type: ItemType;
  key: string;
  title: string;
  matchHint: string | null;
  deadlineAt: Date | null;
  data: Record<string, unknown>;
  missingCount: number;
  removedAt: Date | null;
}

export interface EventDraft {
  kind: EventKind;
  /** Key of the item this event is about (after any rename). */
  itemKey: string;
  payload: Record<string, unknown>;
}

export interface DiffResult {
  inserts: ObservedItem[];
  /** Items seen again: refresh their fields, reset missing count, clear removal. */
  updates: { id: string; item: ObservedItem }[];
  /** Items not seen this time. */
  misses: { id: string; missingCount: number; removed: boolean }[];
  events: EventDraft[];
}
