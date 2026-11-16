import type { ReactNode } from "react";
import styles from "./AppShell.module.css";
import { NavLinks } from "./NavLinks";
import { Wordmark } from "./Wordmark";

/** The signed-in app: the name, two places to go, and the page written on the copy below. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className={styles.bar}>
        <Wordmark href="/alerts" />
        <NavLinks />
      </header>
      <main className={styles.main}>{children}</main>
    </>
  );
}
