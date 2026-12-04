"use client";

import ui from "../../../components/ui.module.css";

/**
 * Saves the seating plan as a PDF through the browser's own print dialog ("Save as PDF" on Android,
 * Share > Print on iPhone). The print stylesheet (globals.css) prints only the plan.
 */
export function SavePlanButton() {
  return (
    <button type="button" className={`${ui.btn} ${ui.primary} ${ui.small}`} onClick={() => window.print()}>
      Save as PDF
    </button>
  );
}
