import { describeEvent, type AlertLine } from "@bahria-alerts/core";

export const LMS_URL = "https://cms.bahria.edu.pk/Logins/Student/Login.aspx";

export interface RenderableEvent {
  kind: string;
  payload: Record<string, unknown>;
  /** The event's id: a tap on the notification opens the alerts page on it. */
  id?: string;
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
  /** Seconds a push service keeps trying an offline phone. A reminder is useless after its deadline. */
  ttlSeconds: number;
  urgency: "normal" | "high";
}

/**
 * Several new things of one kind in one course read as one line ("8 new lecture notes"), so a
 * busy check doesn't become "New lecture notes (+7 more)" with the rest hidden.
 */
const GROUPED: Record<string, (n: number) => string> = {
  "item_created:lecture": (n) => `${n} new lecture notes`,
  "item_created:assignment": (n) => `${n} new assignments`,
  "item_created:quiz": (n) => `${n} quizzes posted`,
  files_added: (n) => `New lecture files in ${n} weeks`,
  solution_released: (n) => `${n} solutions released`,
};

interface PushLine {
  line: Line;
  /** The events behind it (more than one when grouped). */
  count: number;
}

function pushLines(events: RenderableEvent[], opts: RenderOptions): PushLine[] {
  const out: PushLine[] = [];
  const groups = new Map<string, { at: number; titles: string[]; events: RenderableEvent[] }>();
  for (const e of byPriority(events)) {
    const line = describe(e, opts);
    const kind = e.kind === "item_created" ? `item_created:${String(e.payload.itemType)}` : e.kind;
    if (!GROUPED[kind]) {
      out.push({ line, count: 1 });
      continue;
    }
    const key = `${kind}|${line.course ?? ""}`;
    const g = groups.get(key);
    const title = typeof e.payload.title === "string" ? e.payload.title : line.headline;
    if (g) {
      g.titles.push(title);
      g.events.push(e);
      continue;
    }
    groups.set(key, { at: out.length, titles: [title], events: [e] });
    out.push({ line, count: 1 });
  }
  for (const [key, g] of groups) {
    if (g.events.length < 2) continue;
    const kind = key.slice(0, key.indexOf("|"));
    const first = out[g.at]!.line;
    out[g.at] = {
      line: { ...first, label: GROUPED[kind]!(g.events.length), headline: g.titles.join(", "), detail: null },
      count: g.events.length,
    };
  }
  return out;
}

/** One short notification for everything a person gets in one check. Plain text: no HTML in notifications. */
export function renderPush(events: RenderableEvent[], opts: RenderOptions): PushNotice {
  const sorted = byPriority(events);
  const lines = pushLines(events, opts);
  const top = sorted[0]!;
  const first = lines[0]!.line;
  const where = (l: Line) => (l.course ? `${l.course}: ` : "");

  let title: string;
  let body: string;
  if (lines.length === 1) {
    title = `${first.icon} ${first.label}`;
    body = `${where(first)}${first.headline}${first.detail ? `\n${first.detail}` : ""}`;
  } else {
    const others = lines.slice(1).reduce((n, l) => n + l.count, 0);
    title = `${first.icon} ${first.label} (+${others} more)`;
    // A grouped line says what it is ("5 new assignments in COAL Lab: ..."); a single one, where and what.
    const shown = lines.slice(0, 4).map(({ line: l, count }) => (count > 1 ? `${l.icon} ${l.label}${l.course ? ` in ${l.course}` : ""}: ${l.headline}` : `${l.icon} ${where(l)}${l.headline}`));
    const hidden = lines.slice(4).reduce((n, l) => n + l.count, 0);
    body = [...shown, ...(hidden > 0 ? [`…and ${hidden} more`] : [])].join("\n");
  }

  const urgent = events.some((e) => e.kind === "reminder_3h");
  const reminder = urgent || events.some((e) => e.kind === "reminder_24h");
  const url = top.id ? `${ALERTS_PATH}?a=${encodeURIComponent(top.id)}` : ALERTS_PATH;
  // An attendance mark or a seating plan is wanted the moment it lands, so it may wake a sleeping phone too.
  const wakeNow = urgent || events.some((e) => e.kind === "attendance_marked" || e.kind === "seating_plan");
  return { title: clip(title, 100), body: clip(body, 500), url, ttlSeconds: reminder ? 3 * 3600 : 24 * 3600, urgency: wakeNow ? "high" : "normal" };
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
