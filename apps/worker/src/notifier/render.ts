import { formatDeadline, formatTimeLeft } from "@bahria-alerts/core";

export const LMS_URL = "https://cms.bahria.edu.pk/Logins/Student/Login.aspx";

export interface RenderableEvent {
  kind: string;
  payload: Record<string, unknown>;
}

export interface RenderOptions {
  now: Date;
  attendanceWarnBelow: number;
}

interface Line {
  icon: string;
  /** Short label, e.g. "New assignment". */
  label: string;
  /** Course name, when the event belongs to one. */
  course: string | null;
  headline: string;
  detail: string | null;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" ? v : 0);
const when = (v: unknown) => (typeof v === "string" && v ? new Date(v) : null);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

function due(deadline: Date | null, now: Date): string | null {
  if (!deadline) return null;
  return `Due ${formatDeadline(deadline)} (${formatTimeLeft(deadline, now)})`;
}

function describe(event: RenderableEvent, opts: RenderOptions): Line {
  const p = event.payload;
  const course = s(p.courseTitle) || null;
  const title = s(p.title);
  const deadline = when(p.deadline);
  const type = s(p.itemType);

  switch (event.kind) {
    case "item_created":
      if (type === "assignment") return { icon: "📝", label: "New assignment", course, headline: title, detail: due(deadline, opts.now) ?? "No deadline shown" };
      if (type === "lecture") return { icon: "📚", label: "New lecture notes", course, headline: `Week ${s(p.week)}: ${title}`, detail: null };
      if (type === "quiz") return { icon: "🧪", label: "Quiz posted", course, headline: title, detail: null };
      return { icon: "📢", label: "Announcement", course, headline: title, detail: s(p.body) || null };

    case "deadline_changed": {
      const to = when(p.to);
      const from = when(p.from);
      const ext = p.extension as { missingOnly?: boolean } | null;
      const parts = [
        to ? `Now due ${formatDeadline(to)}${to > opts.now ? ` (${formatTimeLeft(to, opts.now)})` : ""}` : "The deadline was removed",
        from ? `Was ${formatDeadline(from)}` : null,
        ext?.missingOnly ? "Extended only for students who have not submitted" : null,
      ].filter(Boolean);
      return { icon: "✏️", label: "Deadline changed", course, headline: title, detail: parts.join(". ") + "." };
    }

    case "file_changed":
      return { icon: "🔄", label: type === "quiz" ? "Quiz file uploaded" : "Assignment file updated", course, headline: title, detail: [s(p.fileName), due(deadline, opts.now)].filter(Boolean).join(". ") || null };

    case "solution_released":
      return { icon: "✅", label: "Solution released", course, headline: title, detail: s(p.fileName) || null };

    case "files_added":
      return { icon: "📚", label: "New lecture files", course, headline: `Week ${s(p.week)}: ${title}`, detail: (p.fileNames as string[] | undefined)?.join(", ") ?? null };

    case "item_removed":
      return { icon: "🗑️", label: "Assignment removed from the LMS", course, headline: title, detail: null };

    case "reminder_24h":
      return { icon: "⏰", label: "Due within 24 hours", course, headline: title, detail: due(deadline, opts.now) };

    case "reminder_3h":
      return { icon: "🚨", label: `Due ${deadline ? formatTimeLeft(deadline, opts.now) : "soon"}`, course, headline: title, detail: deadline ? `Due ${formatDeadline(deadline)}` : null };

    case "attendance_marked": {
      const present = n(p.presentDelta);
      const absent = n(p.absentDelta);
      const pct = typeof p.percentage === "number" ? p.percentage : null;
      const label = absent > 0 && present <= 0 ? "Marked absent" : present > 0 && absent <= 0 ? "Marked present" : "Attendance updated";
      const change = [present > 0 ? `+${hours(present)} present` : null, absent > 0 ? `+${hours(absent)} absent` : null].filter(Boolean).join(", ");
      const total = `Now ${hours(n(p.presentHours))} of ${hours(n(p.totalHours))}${pct !== null ? ` (${pct}%)` : ""}`;
      const warn = pct !== null && pct < opts.attendanceWarnBelow ? ` ⚠️ Below ${opts.attendanceWarnBelow}%.` : "";
      return { icon: absent > 0 && present <= 0 ? "❌" : "✅", label, course: s(p.courseTitle) || s(p.courseCode), headline: change || "Attendance updated", detail: `${total}.${warn}` };
    }

    case "result_posted":
      return { icon: "🎓", label: "Result posted", course: s(p.courseTitle) || s(p.courseCode), headline: `Grade: ${s(p.grade)}`, detail: s(p.previousGrade) ? `Previously ${s(p.previousGrade)}` : null };

    case "survey_lock":
      return { icon: "📋", label: "Teacher surveys are open", course: null, headline: "Your LMS is locked until you fill the teacher surveys on the CMS", detail: "Class alerts keep coming. Your own submission checks resume once the surveys are done." };

    case "account_paused":
      return p.reason === "wrong_password"
        ? { icon: "🔑", label: "Your CMS password was rejected", course: null, headline: "Sign in to Bahria Alerts again to resume your personal alerts", detail: "We stopped trying after two attempts so your CMS account never gets locked. Class alerts keep coming." }
        : { icon: "🔑", label: "Please sign in again", course: null, headline: "Sign in to Bahria Alerts again to resume your personal alerts", detail: "Class alerts keep coming." };

    default:
      return { icon: "ℹ️", label: "Update", course, headline: title || event.kind, detail: null };
  }
}

/** Urgent things first: reminders, then deadline changes, then everything else in arrival order. */
const PRIORITY: Record<string, number> = { reminder_3h: 0, reminder_24h: 1, account_paused: 2, survey_lock: 3, deadline_changed: 4, item_created: 5 };

const describeAll = (events: RenderableEvent[], opts: RenderOptions) =>
  [...events].sort((a, b) => (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9)).map((e) => describe(e, opts));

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

/** One short notification for everything a person gets in one check. Plain text: no HTML in notifications. */
export function renderPush(events: RenderableEvent[], opts: RenderOptions): PushNotice {
  const lines = describeAll(events, opts);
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
  return { title: clip(title, 100), body: clip(body, 500), url: ALERTS_PATH, ttlSeconds: reminder ? 3 * 3600 : 24 * 3600, urgency: urgent ? "high" : "normal" };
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
