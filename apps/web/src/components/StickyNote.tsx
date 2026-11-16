import type { AlertLine } from "@bahria-alerts/core";
import { Glyph } from "./Glyph";
import styles from "./StickyNote.module.css";

export type NoteContent = Pick<AlertLine, "glyph" | "tone" | "label" | "course" | "headline" | "detail">;

/** An alert, the way it lands on your phone: a sticky note slapped onto the copy. */
export function StickyNote({ note, tilt = -3, className, live = false }: { note: NoteContent; tilt?: number; className?: string | undefined; live?: boolean }) {
  return (
    <div
      className={[styles.note, styles[note.tone], className].filter(Boolean).join(" ")}
      style={{ ["--tilt" as string]: `${tilt}deg` }}
      role={live ? "status" : undefined}
    >
      <span className={styles.tape} aria-hidden="true" />
      <div className={styles.top}>
        <Glyph name={note.glyph} size={20} className={styles.glyph} />
        <span className={styles.label}>{note.label}</span>
      </div>
      {note.course && <p className={styles.course}>{note.course}</p>}
      <p className={styles.headline}>{note.headline}</p>
      {note.detail && <p className={styles.detail}>{note.detail}</p>}
    </div>
  );
}
