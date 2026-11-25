import type { ReactNode } from "react";
import styles from "./AppShell.module.css";
import { NavLinks, SettingsLink } from "./NavLinks";
import { Wordmark } from "./Wordmark";

/**
 * The signed-in app. A frosted bar on top (the name, the four places on big screens, the
 * settings gear), the page on a centred column, and on phones a floating frosted tab bar.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <header className={styles.bar}>
        <div className={styles.barInner}>
          <Wordmark href="/today" />
          <NavLinks variant="top" />
          <SettingsLink />
        </div>
      </header>
      <main id="main" className={styles.main}>
        {children}
      </main>
      <NavLinks variant="tabs" />
    </>
  );
}
