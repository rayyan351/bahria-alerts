import type { ReactNode } from "react";
import styles from "./AppShell.module.css";
import { NavLinks } from "./NavLinks";

/** The signed-in app: one phone-width column (centred on big screens) and a floating tab bar. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <main id="main" className={styles.main}>
        {children}
      </main>
      <NavLinks />
    </>
  );
}
