import { formatHours } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { formatPkt } from "../lib/rounds";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";
import { getToday, type TodayClass } from "./today.js";

/*
 * The Android home-screen widget. A student connects it from Settings: we make a read-only key and
 * hand it to the app through an Android intent link (it never travels to a server in a URL). The
 * app then fetches GET /api/widget/today with "Authorization: Bearer <key>".
 */

const { widgetKeys } = schema;
const KEY_PREFIX = "bawk_";
/** Phones per student. Connecting one more replaces the oldest. */
export const MAX_WIDGET_KEYS = 5;
const TOUCH_EVERY_MS = 10 * 60_000;
/** A connected widget refreshes every 30 minutes; one silent this long is on a lost or reset phone. */
const FORGET_AFTER_MS = 30 * 24 * 3_600_000;
/** Must match the Android app's applicationId and its deep-link scheme (apps/android). */
export const ANDROID_PACKAGE = "pk.bahriaalerts.app";
const ANDROID_SCHEME = "bahriaalerts";

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

/** The link that opens the app with the key, or the page to get the app when it isn't installed. */
export function connectLink(key: string, origin: string): string {
  const q = new URLSearchParams({ key, origin });
  const fallback = `${origin}/settings?widget=get-app#widget`;
  return `intent://connect?${q.toString()}#Intent;scheme=${ANDROID_SCHEME};package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

/**
 * A new key for one phone. Keys the app never used are dropped first: they come from a Connect tap
 * whose link was never opened (the app wasn't installed yet, or the student tapped twice), so they
 * would only show up in Settings as a second, phantom widget. So are keys silent for 30 days.
 */
export async function createWidgetKey(deps: WebDeps, userId: string, origin: string): Promise<{ id: string; key: string; connectUrl: string }> {
  const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  const now = deps.now();
  await deps.db
    .delete(widgetKeys)
    .where(and(eq(widgetKeys.userId, userId), or(isNull(widgetKeys.lastUsedAt), lt(widgetKeys.lastUsedAt, new Date(now.getTime() - FORGET_AFTER_MS)))));
  const existing = await deps.db.select({ id: widgetKeys.id }).from(widgetKeys).where(eq(widgetKeys.userId, userId)).orderBy(asc(widgetKeys.lastUsedAt));
  const extra = existing.slice(0, Math.max(0, existing.length - (MAX_WIDGET_KEYS - 1))).map((k) => k.id);
  if (extra.length > 0) await deps.db.delete(widgetKeys).where(inArray(widgetKeys.id, extra));
  const [row] = await deps.db.insert(widgetKeys).values({ keyHash: hash(key), userId, createdAt: now }).returning({ id: widgetKeys.id });
  return { id: row!.id, key, connectUrl: connectLink(key, origin) };
}

export async function removeWidgetKey(deps: WebDeps, userId: string, id: string): Promise<void> {
  const gone = await deps.db.delete(widgetKeys).where(and(eq(widgetKeys.id, id), eq(widgetKeys.userId, userId))).returning({ id: widgetKeys.id });
  if (gone.length === 0) throw new HttpError(404, "NO_WIDGET", "That widget isn't connected.");
}

const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";

/** The student a widget key belongs to. A missing, malformed or revoked key is a 401, so the app asks to reconnect. */
export async function requireWidgetKey(deps: WebDeps, req: Request): Promise<string> {
  const key = bearer(req);
  if (!key.startsWith(KEY_PREFIX) || key.length > 100) throw new HttpError(401, "WIDGET_NOT_CONNECTED", "Connect the widget again from Settings.");
  const [row] = await deps.db.select().from(widgetKeys).where(eq(widgetKeys.keyHash, hash(key)));
  if (!row) throw new HttpError(401, "WIDGET_NOT_CONNECTED", "Connect the widget again from Settings.");
  const now = deps.now();
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
    await deps.db.update(widgetKeys).set({ lastUsedAt: now }).where(eq(widgetKeys.id, row.id));
  }
  return row.userId;
}

/** The app's Firebase token, so the checker can wake the widget the moment a mark is found. */
export async function saveWidgetPushToken(deps: WebDeps, req: Request, token: string): Promise<void> {
  const key = bearer(req);
  if (!key.startsWith(KEY_PREFIX) || key.length > 100) throw new HttpError(401, "WIDGET_NOT_CONNECTED", "Connect the widget again from Settings.");
  const saved = await deps.db.update(widgetKeys).set({ pushToken: token }).where(eq(widgetKeys.keyHash, hash(key))).returning({ id: widgetKeys.id });
  if (saved.length === 0) throw new HttpError(401, "WIDGET_NOT_CONNECTED", "Connect the widget again from Settings.");
  // One phone, one key: a token that moved to a newer key (the app reconnected) leaves the old one.
  await deps.db.update(widgetKeys).set({ pushToken: null }).where(and(eq(widgetKeys.pushToken, token), ne(widgetKeys.id, saved[0]!.id)));
}

/** The app forgets its key (Disconnect, or a new connect link replaced it): forget it here too. Unknown keys are fine. */
export async function revokeOwnWidgetKey(deps: WebDeps, req: Request): Promise<void> {
  const key = bearer(req);
  if (!key.startsWith(KEY_PREFIX) || key.length > 100) return;
  await deps.db.delete(widgetKeys).where(eq(widgetKeys.keyHash, hash(key)));
}

export interface WidgetClass {
  /** Epoch milliseconds, so the phone can tell "on now" from "later" between refreshes. */
  start: number;
  end: number;
  startLabel: string;
  endLabel: string;
  title: string;
  room: string | null;
  mark: "present" | "absent" | "mixed" | "unmarked";
  /** "9 hours left to miss", "1 hour over the limit", or null when unknown. */
  allowance: string | null;
  allowanceState: "safe" | "edge" | "over" | null;
}

export interface WidgetToday {
  version: 1;
  /** "Tuesday 17 Nov". */
  date: string;
  hasTimetable: boolean;
  classes: WidgetClass[];
  next: { label: string; classes: Pick<WidgetClass, "startLabel" | "title" | "room">[] } | null;
  /** When attendance was last read, e.g. "10:42 am", or null. */
  checkedLabel: string | null;
  /** Opened when the widget is tapped. */
  appUrl: string;
}

const PKT = 5 * 3_600_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const local = (d: Date) => new Date(d.getTime() + PKT);

function toWidgetClass(c: TodayClass): WidgetClass {
  const a = c.allowance;
  const known = a && a.state !== "unknown";
  return {
    start: Date.parse(c.start),
    end: Date.parse(c.end),
    startLabel: formatPkt(new Date(c.start)),
    endLabel: formatPkt(new Date(c.end)),
    title: c.courseTitle,
    room: c.room,
    mark: c.mark?.state ?? "unmarked",
    allowance: known ? (a.state === "over" ? `${formatHours(a.overByHours ?? 0)} over the limit` : `${formatHours(a.leftHours ?? 0)} left to miss`) : null,
    allowanceState: known ? (a.state as "safe" | "edge" | "over") : null,
  };
}

/** The widget's card: the Today screen's data, worded and timed for a phone that can't run our code. */
export async function widgetToday(deps: WebDeps, userId: string, origin: string): Promise<WidgetToday> {
  const t = await getToday(deps, userId);
  const now = local(new Date(t.now));
  const next = t.next
    ? {
        label: t.next.daysAhead === 1 ? "Tomorrow" : WEEKDAYS[local(new Date(t.next.date)).getUTCDay()]!,
        classes: t.next.classes.map((c) => ({ startLabel: formatPkt(new Date(c.start)), title: c.courseTitle, room: c.room })),
      }
    : null;
  return {
    version: 1,
    date: `${WEEKDAYS[now.getUTCDay()]} ${now.getUTCDate()} ${MONTHS[now.getUTCMonth()]}`,
    hasTimetable: t.hasTimetable,
    classes: t.today.map(toWidgetClass),
    next,
    checkedLabel: t.checkedAt ? formatPkt(new Date(t.checkedAt)) : null,
    appUrl: `${origin}/today`,
  };
}

/** Connected widgets: keys the app has used at least once, most recently updated first. */
export async function listWidgetKeys(deps: WebDeps, userId: string) {
  const rows = await deps.db
    .select()
    .from(widgetKeys)
    .where(and(eq(widgetKeys.userId, userId), isNotNull(widgetKeys.lastUsedAt)))
    .orderBy(desc(widgetKeys.lastUsedAt));
  return rows.map((r) => ({ id: r.id, addedAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt!.toISOString() }));
}
