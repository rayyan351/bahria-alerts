import styles from "../../components/AppShell.module.css";

/* Shown the moment a tab is tapped, while the page is fetched: the page's shape, written in faint pencil. */
export default function Loading() {
  return (
    <div className={styles.skeleton} role="status" aria-label="Loading">
      <span className={styles.skTitle} />
      <span className={styles.skLine} />
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={styles.skRow} style={{ ["--i" as string]: i }}>
          <span className={styles.skDot} />
          <span className={styles.skText}>
            <span />
            <span />
          </span>
        </span>
      ))}
    </div>
  );
}
