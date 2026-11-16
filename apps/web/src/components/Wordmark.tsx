import Link from "next/link";
import styles from "./Wordmark.module.css";

/** The name, set wide, with the whistle as its dot. */
export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className={styles.mark} aria-label="Bahria Alerts, home">
      <span className={styles.word}>Bahria</span>
      <span className={styles.word}>Alerts</span>
      <svg className={styles.whistle} viewBox="0 0 28 16" aria-hidden="true" focusable="false">
        <rect x="1.5" y="3" width="20" height="10" rx="5" />
        <circle cx="17.5" cy="8" r="2.4" />
        <path d="M21 5 L26.5 2.5" />
      </svg>
    </Link>
  );
}
