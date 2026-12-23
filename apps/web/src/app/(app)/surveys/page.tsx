import { CMS_LOGIN_URL } from "@bahria-alerts/portal-client";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import ui from "../../../components/ui.module.css";
import { ago } from "../../../lib/time";
import { getDeps } from "../../../server/deps";
import { pageSession } from "../../../server/page-session";
import { getSurveys, type SurveysView } from "../../../server/surveys";
import { SurveySetup } from "./SurveySetup";
import styles from "./surveys.module.css";

export const metadata: Metadata = { title: "Teacher surveys" };
export const dynamic = "force-dynamic";

/*
 * Teacher surveys: what's waiting on the CMS, the student's choice (fill them myself, or let Bahria
 * Alerts fill them with answers they pick and review first), and what was sent.
 */
export default async function SurveysPage() {
  const session = await pageSession();
  if (!session) redirect("/signin");
  const deps = getDeps();
  const now = deps.now();
  const view = await getSurveys(deps, session.userId);

  return (
    <>
      <header className={`${ui.pageHead} rise`}>
        <h1 className={ui.pageTitle}>Teacher surveys</h1>
        <p className={ui.pageSub}>{statusLine(view)}</p>
      </header>

      {view.stoppedReason && view.mode === "auto" ? (
        <div className={`${ui.banner} ${ui.bannerBad}`} role="status">
          <p>
            <strong>Filling stopped.</strong> The CMS didn&apos;t accept a survey, so nothing more was sent. Check your answers and start again, or fill the rest on the CMS.
          </p>
        </div>
      ) : null}

      <SurveySetup view={view} cmsUrl={CMS_LOGIN_URL} />

      {view.history.length > 0 ? (
        <section className={ui.section} aria-labelledby="sent">
          <h2 id="sent" className={ui.sectionTitle}>
            What was sent
          </h2>
          <ul className={`${ui.card} ${ui.list}`}>
            {view.history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <div className={ui.row}>
                  <span className={ui.rowMain}>
                    <span className={`${ui.rowTitle} ${ui.clamp2}`}>{h.course}</span>
                    <span className={ui.rowSub}>
                      {h.kind}, {ago(new Date(h.at), now)}
                    </span>
                  </span>
                  <Outcome outcome={h.outcome} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className={`${ui.footnote} ${styles.footnote}`}>
        Surveys are sent one at a time, only after you confirm, and only with the answers you saw. Nothing is retried on its own: if the CMS doesn&apos;t accept one, filling stops and you
        get an alert.
      </p>
    </>
  );
}

function statusLine(v: SurveysView): string {
  const n = v.pending.length;
  if (n > 0) return `${n} ${n === 1 ? "survey is" : "surveys are"} waiting on your CMS.${v.locked ? " Your LMS stays locked until they’re done." : ""}`;
  if (v.locked) return "Surveys are blocking your LMS. The list shows up after your next check.";
  return "No surveys waiting. They open after mids and finals, and you’ll get an alert.";
}

const OUTCOME: Record<string, { text: string; cls: string }> = {
  accepted: { text: "Sent ✓", cls: ui.pillGood! },
  not_accepted: { text: "Not accepted", cls: ui.pillBad! },
  unanswerable: { text: "Needs you", cls: ui.pillWarn! },
  error: { text: "Didn’t go through", cls: ui.pillWarn! },
};

function Outcome({ outcome }: { outcome: string }) {
  const o = OUTCOME[outcome] ?? { text: outcome, cls: "" };
  return <span className={`${ui.pill} ${o.cls}`}>{o.text}</span>;
}
