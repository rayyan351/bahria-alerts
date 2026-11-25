import styles from "../../components/AppShell.module.css";

/* Shown the moment a tab is tapped, while the page is fetched: the page's shape, shimmering. */
export default function Loading() {
  return (
    <div className={styles.skeleton} role="status" aria-label="Loading">
      <span className={styles.skTitle} />
      <span className={styles.skLine} />
      <span className={styles.skCard} />
    </div>
  );
}
