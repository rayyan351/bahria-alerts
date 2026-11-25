"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ui from "../../../components/ui.module.css";
import { pushState, type PushState } from "../../../lib/push-client";

/** A nudge, only when this phone could get notifications but doesn't yet. */
export function DevicePrompt() {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => {
    pushState().then(setState, () => setState("unsupported"));
  }, []);
  if (state !== "off" && state !== "ios-needs-home-screen") return null;

  return (
    <div className={ui.banner}>
      <p>
        <strong>Get these as notifications.</strong> Right now this {state === "ios-needs-home-screen" ? "iPhone" : "device"} only shows them here.
      </p>
      <Link href="/setup" className={`${ui.btn} ${ui.primary} ${ui.small}`}>
        Turn on alerts
      </Link>
    </div>
  );
}
