import { formatHours } from "./attendance.js";
import { formatGpa } from "./exams.js";
import { attendanceChangeOf } from "./personal.js";
import { formatDeadline, formatTimeLeft } from "./format.js";

/*
 * How each alert is worded. Shared by email, push notifications and the web app, so an alert reads
 * the same everywhere. Pure: no HTML (callers escape), no clock (callers pass `now`).
 */

export interface DescribableEvent {
  kind: string;
  payload: Record<string, unknown>;
}

export interface DescribeOptions {
  now: Date;
  /** No longer used for wording (attendance is judged over the whole semester now); kept so callers needn't change. */
  attendanceWarnBelow: number;
}

/** Which drawn icon the web app shows. Emails and notifications use `icon` (an emoji) instead. */
export type AlertGlyph =
  | "assignment" | "lecture" | "quiz" | "announcement" | "deadline" | "file" | "solution" | "removed"
  | "reminder" | "urgent" | "present" | "absent" | "result" | "seat" | "survey" | "account" | "community";

/** How it should feel: urgent (act now), good, bad, or plain news. */
export type AlertTone = "urgent" | "good" | "bad" | "news";

export interface AlertLine {
  icon: string;
  glyph: AlertGlyph;
  tone: AlertTone;
  /** Short label, e.g. "New assignment". */
  label: string;
  /** Course name, when the event belongs to one. */
  course: string | null;
  headline: string;
  detail: string | null;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");

/** "Week-02-Notes.pdf, Week-02-Lab.pdf", or "2 new files" when the LMS doesn't say their names. */
function filesDetail(p: Record<string, unknown>): string | null {
  const names = Array.isArray(p.fileNames) ? p.fileNames.filter((f): f is string => typeof f === "string") : [];
  if (names.length > 0) return names.join(", ");
  const n = typeof p.count === "number" ? p.count : 0;
  return n > 0 ? (n === 1 ? "1 new file" : `${n} new files`) : null;
}
const n = (v: unknown) => (typeof v === "number" ? v : 0);
const when = (v: unknown) => (typeof v === "string" && v ? new Date(v) : null);
const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

function due(deadline: Date | null, now: Date): string | null {
  if (!deadline) return null;
  return `Due ${formatDeadline(deadline)} (${formatTimeLeft(deadline, now)})`;
}

export function describeEvent(event: DescribableEvent, opts: DescribeOptions): AlertLine {
  const p = event.payload;
  const course = s(p.courseTitle) || null;
  const title = s(p.title);
  const deadline = when(p.deadline);
  const type = s(p.itemType);

  switch (event.kind) {
    case "item_created":
      if (type === "assignment") return { icon: "📝", glyph: "assignment", tone: "news", label: "New assignment", course, headline: title, detail: due(deadline, opts.now) ?? "No deadline shown" };
      if (type === "lecture") return { icon: "📚", glyph: "lecture", tone: "news", label: "New lecture notes", course, headline: `Week ${s(p.week)}: ${title}`, detail: null };
      if (type === "quiz") return { icon: "🧪", glyph: "quiz", tone: "news", label: "Quiz posted", course, headline: title, detail: null };
      return { icon: "📢", glyph: "announcement", tone: "news", label: "Announcement", course, headline: title, detail: s(p.body) || null };

    case "deadline_changed": {
      const to = when(p.to);
      const from = when(p.from);
      const ext = p.extension as { missingOnly?: boolean } | null;
      const parts = [
        to ? `Now due ${formatDeadline(to)}${to > opts.now ? ` (${formatTimeLeft(to, opts.now)})` : ""}` : "The deadline was removed",
        from ? `Was ${formatDeadline(from)}` : null,
        ext?.missingOnly ? "Extended only for students who have not submitted" : null,
      ].filter(Boolean);
      return { icon: "✏️", glyph: "deadline", tone: "news", label: "Deadline changed", course, headline: title, detail: parts.join(". ") + "." };
    }

    case "file_changed":
      return {
        icon: "🔄", glyph: "file", tone: "news", label: type === "quiz" ? "Quiz file uploaded" : "Assignment file updated", course, headline: title,
        detail: [s(p.fileName), due(deadline, opts.now)].filter(Boolean).join(". ") || null,
      };

    case "solution_released":
      return { icon: "✅", glyph: "solution", tone: "good", label: "Solution released", course, headline: title, detail: s(p.fileName) || null };

    case "files_added":
      return { icon: "📚", glyph: "lecture", tone: "news", label: "New lecture files", course, headline: `Week ${s(p.week)}: ${title}`, detail: filesDetail(p) };

    case "item_removed":
      return { icon: "🗑️", glyph: "removed", tone: "news", label: "Assignment removed from the LMS", course, headline: title, detail: null };

    case "reminder_24h":
      return { icon: "⏰", glyph: "reminder", tone: "urgent", label: "Due within 24 hours", course, headline: title, detail: due(deadline, opts.now) };

    case "reminder_3h":
      return { icon: "🚨", glyph: "urgent", tone: "urgent", label: `Due ${deadline ? formatTimeLeft(deadline, opts.now) : "soon"}`, course, headline: title, detail: deadline ? `Due ${formatDeadline(deadline)}` : null };

    case "attendance_marked": {
      const c = attendanceChangeOf(p);
      const pct = typeof p.percentage === "number" ? p.percentage : null;
      const marked = c.markedPresent + c.markedAbsent > 0;
      const corrected = c.toPresent + c.toAbsent > 0;
      // Worse news only: nothing went the student's way (no present hours, new or switched).
      const onlyAbsent = c.markedAbsent + c.toAbsent > 0 && c.markedPresent + c.toPresent <= 0;
      const label = !marked
        ? "Attendance corrected"
        : corrected || (c.markedPresent > 0 && c.markedAbsent > 0)
          ? "Attendance updated"
          : c.markedAbsent > 0 ? "Marked absent" : "Marked present";
      const change = [
        c.markedPresent > 0 ? `+${hours(c.markedPresent)} present` : null,
        c.markedAbsent > 0 ? `+${hours(c.markedAbsent)} absent` : null,
        c.toPresent > 0 ? `${hours(c.toPresent)} changed from absent to present` : null,
        c.toAbsent > 0 ? `${hours(c.toAbsent)} changed from present to absent` : null,
        c.removedHours > 0 ? `${hours(c.removedHours)} taken off` : null,
      ].filter(Boolean).join(", ");
      const courseName = s(p.courseTitle) || s(p.courseCode);
      // Newer alerts know the course's semester allowance (25% of its hours over 16 weeks).
      if (typeof p.allowedAbsentHours === "number") {
        const allowed = formatHours(p.allowedAbsentHours);
        const over = typeof p.overByHours === "number" && p.overByHours > 0;
        const left = n(p.leftHours);
        const classes = typeof p.classesLeft === "number" ? ` (${p.classesLeft} ${p.classesLeft === 1 ? "class" : "classes"})` : "";
        const detail = over
          ? `You've now missed ${formatHours(n(p.absentHours))}, more than the ${allowed} allowed this semester. ⚠️`
          : left <= 0
            ? `You've used all ${allowed} you can miss this semester. Don't miss any more classes. ⚠️`
            : `Missed ${formatHours(n(p.absentHours))} of the ${allowed} allowed this semester. ${formatHours(left)}${classes} left.`;
        return {
          icon: onlyAbsent ? "❌" : "✅", glyph: onlyAbsent ? "absent" : "present", tone: onlyAbsent || over || left <= 0 ? "bad" : "good", label,
          course: courseName, headline: change || "Attendance updated", detail,
        };
      }
      const total = `Now ${hours(n(p.presentHours))} of ${hours(n(p.totalHours))}${pct !== null ? ` (${pct}%)` : ""}`;
      return {
        icon: onlyAbsent ? "❌" : "✅", glyph: onlyAbsent ? "absent" : "present", tone: onlyAbsent ? "bad" : "good", label,
        course: courseName, headline: change || "Attendance updated", detail: `${total}.`,
      };
    }

    case "result_posted":
      return { icon: "🎓", glyph: "result", tone: "good", label: "Result posted", course: s(p.courseTitle) || s(p.courseCode), headline: `Grade: ${s(p.grade)}`, detail: s(p.previousGrade) ? `Previously ${s(p.previousGrade)}` : null };

    case "gpa_posted": {
      const gpa = typeof p.gpa === "number" ? formatGpa(p.gpa) : "?";
      const prevGpa = typeof p.previousGpa === "number" ? formatGpa(p.previousGpa) : null;
      const cgpa = typeof p.cgpa === "number" ? `CGPA ${formatGpa(p.cgpa)}` : null;
      return {
        icon: "🎓", glyph: "result", tone: "good", label: prevGpa ? "GPA updated" : "GPA posted", course: s(p.semester) || null,
        headline: `GPA ${gpa}${prevGpa ? ` (was ${prevGpa})` : ""}`, detail: cgpa ? `${cgpa} overall.` : null,
      };
    }

    case "seating_plan": {
      const exams = n(p.exams);
      const papers = `${exams} ${exams === 1 ? "paper" : "papers"}`;
      const updated = p.updated === true;
      const changes = Array.isArray(p.changes) ? (p.changes as { title?: unknown; line?: unknown }[]) : [];
      const base = { icon: "🪑", glyph: "seat", tone: "urgent", label: updated ? "Exam seating plan changed" : "Exam seating plan is out", course: null } as const;
      if (changes.length === 1) return { ...base, headline: s(changes[0]!.title), detail: `Now: ${s(changes[0]!.line)}.` };
      if (changes.length > 1) {
        const titles = changes.slice(0, 3).map((c) => s(c.title));
        const more = changes.length - titles.length;
        return { ...base, headline: `${changes.length} papers changed: ${titles.join(", ")}${more > 0 ? ` and ${more} more` : ""}`, detail: "Check their dates, rooms and seats again." };
      }
      // Rooms can come days after the dates. Alerts from before 24 Dec 2026 have no `rooms`.
      const rooms = typeof p.rooms === "number" ? p.rooms : exams;
      return {
        ...base,
        headline: exams === 0 ? "Your exam rooms and seats" : rooms < exams ? `${papers}, ${rooms === 0 ? "no rooms yet" : `rooms for ${rooms} so far`}` : `Your rooms and seats for ${papers}`,
        detail: updated ? "Something in your plan moved. Check it again before your next paper." : s(p.first) ? `First: ${s(p.first)}.` : "Open it in Bahria Alerts to see or save it.",
      };
    }

    case "survey_lock":
      return { icon: "📋", glyph: "survey", tone: "urgent", label: "Teacher surveys are open", course: null, headline: "Your LMS is locked until the teacher surveys are done", detail: "Fill them on the CMS, or let Bahria Alerts fill them for you with answers you choose. Attendance and result alerts keep coming." };

    case "surveys_filled": {
      const filled = n(p.filled);
      const remaining = n(p.remaining);
      const word = (k: number) => (k === 1 ? "survey" : "surveys");
      return remaining === 0
        ? { icon: "✅", glyph: "survey", tone: "good", label: "Teacher surveys done", course: null, headline: `${filled} ${word(filled)} filled with your answers`, detail: "Your LMS is open again." }
        : { icon: "📋", glyph: "survey", tone: "news", label: "Filling your teacher surveys", course: null, headline: `${filled} ${word(filled)} filled, ${remaining} to go`, detail: "The rest are filled at the next checks." };
    }

    case "survey_needs_you":
      return {
        icon: "📋", glyph: "survey", tone: "urgent", label: "A teacher survey needs you", course: s(p.courseTitle) || null,
        headline: p.reason === "not_accepted" ? "The CMS didn't take a survey we filled" : "A survey asks something we can't answer for you",
        detail: p.reason === "needs_about"
          ? "Answer the few “About you” questions in Bahria Alerts, or fill it on the CMS."
          : "Please fill it on the CMS. The others are still filled for you.",
      };

    case "community_hours": {
      const total = typeof p.totalHours === "number" ? ` Total: ${hours(p.totalHours)}.` : "";
      const prev = typeof p.previousHours === "number" ? p.previousHours : null;
      return {
        icon: "🤝", glyph: "community", tone: "good", label: prev === null ? "Community service credited" : "Community service hours updated", course: null,
        headline: `${hours(n(p.hours))} for ${s(p.organization)}`,
        detail: (prev === null ? `${s(p.semester)}.` : `Was ${hours(prev)}.`) + total,
      };
    }

    case "account_paused":
      return p.reason === "wrong_password"
        ? { icon: "🔑", glyph: "account", tone: "urgent", label: "Your CMS password was rejected", course: null, headline: "Sign in to Bahria Alerts again to resume your personal alerts", detail: "We stopped trying after two attempts so your CMS account never gets locked. Class alerts keep coming." }
        : { icon: "🔑", glyph: "account", tone: "urgent", label: "Please sign in again", course: null, headline: "Sign in to Bahria Alerts again to resume your personal alerts", detail: "Class alerts keep coming." };

    default:
      return { icon: "ℹ️", glyph: "announcement", tone: "news", label: "Update", course, headline: title || event.kind, detail: null };
  }
}
