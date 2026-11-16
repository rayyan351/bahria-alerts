import type { ReactNode } from "react";
import { AppShell } from "../../components/AppShell";

/* Every signed-in screen shares one shell, so the bar and tabs stay put while pages change. */
export default function SignedInLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
