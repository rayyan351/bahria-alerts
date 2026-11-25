import ui from "../../../components/ui.module.css";

/** "This row opens something": a quiet arrow at the end of a row, or pointing back. */
export function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg className={ui.chevron} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={back ? "M15 5 8 12l7 7" : "m9 5 7 7-7 7"} />
    </svg>
  );
}
