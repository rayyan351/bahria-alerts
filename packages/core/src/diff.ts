import type { DiffResult, EventDraft, ObservedItem, StoredItem } from "./types.js";

/** An item must be missing from this many successful checks in a row before we call it removed. */
export const REMOVE_AFTER_MISSES = 2;

const time = (d: Date | null) => (d ? d.getTime() : null);
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/**
 * A link that wasn't there last time and is now. Since 17 Nov 2026 the LMS links no longer name
 * their file, so presence is what we can compare. Only an explicit `false` before counts: rows
 * stored before these flags existed (undefined) never fire, so the switch-over sends nothing.
 */
const appeared = (prev: Record<string, unknown>, next: Record<string, unknown>, flag: string) => prev[flag] === false && next[flag] === true;

function createdEvent(item: ObservedItem): EventDraft {
  return {
    kind: "item_created",
    itemKey: item.key,
    payload: { itemType: item.type, title: item.title, deadline: iso(item.deadlineAt), ...item.data },
  };
}

/** Events for one item that existed before and was seen again. */
function compare(prev: StoredItem, next: ObservedItem): EventDraft[] {
  const events: EventDraft[] = [];
  const base = { itemType: next.type, title: next.title };
  const push = (kind: EventDraft["kind"], payload: Record<string, unknown>) =>
    events.push({ kind, itemKey: next.key, payload: { ...base, ...payload } });

  if (next.type === "assignment") {
    if (time(prev.deadlineAt) !== time(next.deadlineAt)) {
      push("deadline_changed", { from: iso(prev.deadlineAt), to: iso(next.deadlineAt), extension: next.data.extension ?? null });
    }
    const file = str(next.data.fileName);
    if (file && file !== str(prev.data.fileName)) push("file_changed", { fileName: file, deadline: iso(next.deadlineAt) });
  }

  if (next.type === "assignment" || next.type === "quiz") {
    const solution = str(next.data.solutionFileName);
    if ((solution && !str(prev.data.solutionFileName)) || appeared(prev.data, next.data, "hasSolution")) push("solution_released", { fileName: solution });
  }

  if (next.type === "quiz") {
    const file = str(next.data.quizFileName);
    if ((file && !str(prev.data.quizFileName)) || appeared(prev.data, next.data, "hasQuizFile")) push("file_changed", { fileName: file });
  }

  if (next.type === "lecture") {
    const before = new Set(strList(prev.data.fileNames));
    const added = strList(next.data.fileNames).filter((f) => !before.has(f));
    const was = prev.data.fileCount;
    const now = next.data.fileCount;
    if (added.length > 0) push("files_added", { week: next.data.week ?? null, fileNames: added });
    // Names unreadable: more files than last time is still news.
    else if (typeof was === "number" && typeof now === "number" && now > was) push("files_added", { week: next.data.week ?? null, fileNames: [], count: now - was });
  }

  return events;
}

/**
 * Compares what we stored for one course and item type with what the LMS shows now.
 *
 * Only call this with the result of a SUCCESSFUL fetch. An empty `observed` list means
 * "the LMS really shows nothing", so stored items start counting as missing.
 *
 * `baseline: true` (first ever check of this course/type) saves everything and reports nothing.
 */
export function diffItems(stored: StoredItem[], observed: ObservedItem[], opts: { baseline: boolean }): DiffResult {
  const result: DiffResult = { inserts: [], updates: [], misses: [], events: [] };
  const emit = (events: EventDraft[]) => {
    if (!opts.baseline) result.events.push(...events);
  };

  const storedByKey = new Map(stored.map((s) => [s.key, s]));
  const matched = new Map<StoredItem, ObservedItem>();
  const unmatchedObserved: ObservedItem[] = [];

  for (const item of observed) {
    const prev = storedByKey.get(item.key);
    if (prev && !matched.has(prev)) matched.set(prev, item);
    else unmatchedObserved.push(item);
  }

  // Second chance: the teacher edited a title, so the key changed. If exactly one unmatched item on
  // each side shares the same number/week, it is the same item renamed, not a removal plus a new item.
  let unmatchedStored = stored.filter((s) => !matched.has(s) && s.removedAt === null);
  const byHint = <T extends { matchHint: string | null }>(list: T[]) => {
    const map = new Map<string, T[]>();
    for (const x of list) if (x.matchHint) map.set(x.matchHint, [...(map.get(x.matchHint) ?? []), x]);
    return map;
  };
  const storedHints = byHint(unmatchedStored);
  const stillNew: ObservedItem[] = [];
  for (const [hint, group] of byHint(unmatchedObserved)) {
    const candidates = storedHints.get(hint) ?? [];
    if (group.length === 1 && candidates.length === 1) matched.set(candidates[0]!, group[0]!);
  }
  const renamed = new Set(matched.values());
  for (const item of unmatchedObserved) if (!renamed.has(item)) stillNew.push(item);
  unmatchedStored = unmatchedStored.filter((s) => !matched.has(s));

  for (const [prev, next] of matched) {
    result.updates.push({ id: prev.id, item: next });
    // An item that was removed and came back is announced again as new.
    emit(prev.removedAt ? [createdEvent(next)] : compare(prev, next));
  }

  for (const item of stillNew) {
    result.inserts.push(item);
    emit([createdEvent(item)]);
  }

  for (const prev of unmatchedStored) {
    const missingCount = prev.missingCount + 1;
    const removed = missingCount >= REMOVE_AFTER_MISSES;
    result.misses.push({ id: prev.id, missingCount, removed });
    if (removed && prev.type === "assignment") {
      emit([{ kind: "item_removed", itemKey: prev.key, payload: { itemType: prev.type, title: prev.title, deadline: iso(prev.deadlineAt) } }]);
    }
  }

  return result;
}
