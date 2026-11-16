import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "../../components/AppShell";
import { pageSession } from "../../server/page-session";

/*
 * Every signed-in screen shares one shell, so the bar and tabs stay put while pages change.
 * Signed-out visitors are sent to sign in here, before anything streams, so they get a real redirect
 * instead of a flash of the loading sketch.
 */
export default async function SignedInLayout({ children }: { children: ReactNode }) {
  if (!(await pageSession())) redirect("/signin");
  return <AppShell>{children}</AppShell>;
}
