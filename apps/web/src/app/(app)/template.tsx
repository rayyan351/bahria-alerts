import type { ReactNode } from "react";
import styles from "../../components/AppShell.module.css";

/* Re-mounted on each page change (unlike the layout), so each new page settles in gently. */
export default function PageTemplate({ children }: { children: ReactNode }) {
  return <div className={styles.page}>{children}</div>;
}
