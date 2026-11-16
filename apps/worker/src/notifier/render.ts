import { describeEvent, type AlertLine } from "@bahria-alerts/core";

export const LMS_URL = "https://cms.bahria.edu.pk/Logins/Student/Login.aspx";

export interface RenderableEvent {
  kind: string;
  payload: Record<string, unknown>;
  /** The event's id: a tap on the notification opens the alerts page on it. */
  id?: string;
  /** Where the thing lives on the LMS, and what the button says ("Submit on LMS"). */
  lms?: { label: string; url: string } | null;
}

export interface RenderOptions {
  now: Date;
  attendanceWarnBelow: number;
}

type Line = AlertLine;
const describe = describeEvent;
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Urgent things first: reminders, then deadline changes, then everything else in arrival order. */
const PRIORITY: Record<string, number> = { reminder_3h: 0, reminder_24h: 1, account_paused: 2, survey_lock: 3, deadline_changed: 4, item_created: 5 };

const byPriority = (events: RenderableEvent[]) => [...events].sort((a, b) => (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9));
const describeAll = (events: RenderableEvent[], opts: RenderOptions) => byPriority(events).map((e) => describe(e, opts));

const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

/** Where a tap on a notification opens, relative to the web app. */
export const ALERTS_PATH = "/alerts";

export interface PushNotice {
  title: string;
  body: string;
  url: string;
  /**
   * Buttons inside the notification (Android and desktop Chrome; iPhones show none, and a tap opens
   * the alert, which has the same button). Only for a single alert, so a button is never ambiguous.
   */
  actions: { action: "lms"; title: string; url: string }[];
  /** Seconds a push service keeps trying an offline phone. A reminder is useless after its deadline. */
  ttlSeconds: number;
  urgency: "normal" | "high";
}

/** One short notification for everything a person gets in one check. Plain text: no HTML in notifications. */
export function renderPush(events: RenderableEvent[], opts: RenderOptions): PushNotice {
  const sorted = byPriority(events);
  const lines = sorted.map((e) => describe(e, opts));
  const top = sorted[0]!;
  const first = lines[0]!;
  const where = (l: Line) => (l.course ? `${l.course}: ` : "");

  let title: string;
  let body: string;
  if (lines.length === 1) {
    title = `${first.icon} ${first.label}`;
    body = `${where(first)}${first.headline}${first.detail ? `\n${first.detail}` : ""}`;
  } else {
    title = `${first.icon} ${first.label} (+${lines.length - 1} more)`;
    const shown = lines.slice(0, 4).map((l) => `${l.icon} ${where(l)}${l.headline}`);
    body = [...shown, ...(lines.length > 4 ? [`…and ${lines.length - 4} more`] : [])].join("\n");
  }

  const urgent = events.some((e) => e.kind === "reminder_3h");
  const reminder = urgent || events.some((e) => e.kind === "reminder_24h");
  const url = top.id ? `${ALERTS_PATH}?a=${encodeURIComponent(top.id)}` : ALERTS_PATH;
  const actions = events.length === 1 && top.lms ? [{ action: "lms" as const, title: clip(top.lms.label, 30), url: top.lms.url }] : [];
  return { title: clip(title, 100), body: clip(body, 500), url, actions, ttlSeconds: reminder ? 3 * 3600 : 24 * 3600, urgency: urgent ? "high" : "normal" };
}

export function renderDigest(events: RenderableEvent[], opts: RenderOptions): { subject: string; text: string; html: string } {
  const lines = describeAll(events, opts);
  const first = lines[0]!;

  const subject =
    lines.length === 1
      ? `${first.icon} ${first.label}: ${first.course ? `${first.course}, ` : ""}${first.headline}`.slice(0, 140)
      : `${first.icon} ${first.label}: ${first.headline} (+${lines.length - 1} more)`.slice(0, 140);

  const text =
    lines
      .map((l) => [`${l.icon} ${l.label}${l.course ? ` · ${l.course}` : ""}`, `   ${l.headline}`, l.detail ? `   ${l.detail}` : null].filter(Boolean).join("\n"))
      .join("\n\n") + `\n\nOpen the portal: ${LMS_URL}\n`;

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1917">
<div style="max-width:560px;margin:0 auto">
${lines
  .map(
    (l) => `<div style="background:#ffffff;border:1px solid #e7e5e4;border-radius:12px;padding:16px 18px;margin-bottom:12px">
<div style="font-size:13px;color:#57534e">${l.icon} ${esc(l.label)}${l.course ? ` · ${esc(l.course)}` : ""}</div>
<div style="font-size:17px;font-weight:600;margin-top:4px">${esc(l.headline)}</div>
${l.detail ? `<div style="font-size:14px;color:#44403c;margin-top:6px">${esc(l.detail)}</div>` : ""}
</div>`,
  )
  .join("\n")}
<a href="${LMS_URL}" style="display:inline-block;background:#1c1917;color:#ffffff;text-decoration:none;font-size:14px;padding:10px 16px;border-radius:8px">Open the portal</a>
<div style="font-size:12px;color:#78716c;margin-top:16px">Bahria Alerts is a student project and is not run by Bahria University. Always check the LMS before a deadline.</div>
</div></body></html>`;

  return { subject, text, html };
}
