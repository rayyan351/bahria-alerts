import type { AlertLine } from "@bahria-alerts/core";
import { Glyph } from "./Glyph";
import styles from "./StickyNote.module.css";

export type NoteContent = Pick<AlertLine, "glyph" | "tone" | "label" | "course" | "headline" | "detail">;

/** An alert the way it lands on a phone: a notification card, worded by the real notification code. */
export function StickyNote({ note, className, live = false }: { note: NoteContent; tilt?: number; className?: string | undefined; live?: boolean }) {
  return (
    <div className={[styles.note, styles[note.tone], className].filter(Boolean).join(" ")} role={live ? "status" : undefined}>
      <div className={styles.app}>
        <span className={styles.appIcon} aria-hidden="true">
          <Glyph name={note.glyph} size={14} />
        </span>
        <span className={styles.appName}>Bahria Alerts</span>
        <span className={styles.when}>now</span>
      </div>
      <p className={styles.label}>{note.label}</p>
      <p className={styles.headline}>
        {note.course ? `${note.course}: ` : ""}
        {note.headline}
      </p>
      {note.detail && <p className={styles.detail}>{note.detail}</p>}
    </div>
  );
}
