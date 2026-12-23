import type { AlertGlyph } from "@bahria-alerts/core";

/* Small ballpoint icons, one per kind of alert. 24 x 24, drawn with round 2 px strokes. */

const PATHS: Record<AlertGlyph, string[]> = {
  assignment: ["M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M14 3v4h4", "M9 12h6", "M9 16h4"],
  lecture: ["M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5Z", "M20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0Z"],
  quiz: ["M9 3h6", "M10 3v5l-4.5 8.5A3 3 0 0 0 8.2 21h7.6a3 3 0 0 0 2.7-4.5L14 8V3", "M7.5 14h9"],
  announcement: ["M4 10v4h3l7 4V6L7 10Z", "M18 9.5a3.5 3.5 0 0 1 0 5"],
  deadline: ["M4 20l1-4L16 5l3 3L8 19Z", "M14 7l3 3"],
  file: ["M20 12a8 8 0 1 1-2.3-5.6", "M20 4v4.5h-4.5"],
  solution: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M8 12.5l2.7 2.7L16.5 9"],
  removed: ["M5 7h14", "M10 4h4", "M7 7l1 13h8l1-13", "M10.5 11v5", "M13.5 11v5"],
  reminder: ["M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", "M12 9v4l2.5 2", "M5 4L3 6", "M19 4l2 2"],
  urgent: ["M12 3 2.5 20h19Z", "M12 10v4.5", "M12 17.5v.01"],
  present: ["M4 12.5l5 5L20 6.5"],
  absent: ["M6 6l12 12", "M18 6 6 18"],
  result: ["M12 4 3 8.5 12 13l9-4.5Z", "M6.5 10.5V15c3 2.5 8 2.5 11 0v-4.5", "M21 8.5V14"],
  seat: ["M8 3.5v10", "M8 13.5h9", "M8 13.5V21", "M17 13.5V21", "M8 17.5h9"],
  survey: ["M8 4h8v3H8Z", "M16 5.5h2a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1h2", "M8.5 12.5l2 2 4-4"],
  account: ["M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2", "M13.2 6.3 20 13v3h-3v2h-2.5"],
  community: ["M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z", "M9 12h6", "M12 9v6"],
};

export function Glyph({ name, size = 24, className }: { name: AlertGlyph; size?: number; className?: string | undefined }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
