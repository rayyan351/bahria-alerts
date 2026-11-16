import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "../../components/AppShell";
import { getDeps } from "../../server/deps";
import { pageSession } from "../../server/page-session";
import { PushSetup } from "./PushSetup";

export const metadata: Metadata = { title: "Turn on alerts" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!(await pageSession())) redirect("/signin");
  return (
    <AppShell>
      <PushSetup vapidPublicKey={getDeps().vapidPublicKey ?? null} />
    </AppShell>
  );
}
