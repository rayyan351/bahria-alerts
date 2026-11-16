import type { ReactNode } from "react";
import styles from "./AppShell.module.css";
import { NavLinks } from "./NavLinks";
import { Wordmark } from "./Wordmark";

/**
 * The signed-in app. Big screens: the name and four places to go along the top.
 * Phones: the name on top, and the same four places as big tabs under the thumb.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <header className={styles.bar}>
        <Wordmark href="/today" />
        <NavLinks variant="top" />
      </header>
      <main id="main" className={styles.main}>
        {children}
      </main>
      <NavLinks variant="tabs" />
    </>
  );
}
