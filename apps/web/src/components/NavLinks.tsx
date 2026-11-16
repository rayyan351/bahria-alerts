"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./AppShell.module.css";

/* The four places in the app. Each has a drawn icon and a plain word, never an icon alone. */
const LINKS = [
  {
    href: "/today",
    label: "Today",
    icon: ["M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 2.5v2", "M12 19.5v2", "M4.6 4.6l1.4 1.4", "M18 18l1.4 1.4", "M2.5 12h2", "M19.5 12h2", "M4.6 19.4 6 18", "M18 6l1.4-1.4"],
  },
  { href: "/alerts", label: "Alerts", icon: ["M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z", "M10 20.5a2.2 2.2 0 0 0 4 0", "M12 3v2"] },
  { href: "/attendance", label: "Attendance", icon: ["M4.5 6.5h15v13h-15Z", "M4.5 10.5h15", "M8.5 4v4", "M15.5 4v4", "M9 15l2 2 4-4"] },
  {
    href: "/settings",
    label: "Settings",
    icon: ["M4 7h9", "M17 7h3", "M4 17h3", "M11 17h9", "M15 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z", "M9 19.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"],
  },
] as const;

function Icon({ paths }: { paths: readonly string[] }) {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** `top`: links in the header (big screens). `tabs`: the bottom tab bar (phones). */
export function NavLinks({ variant }: { variant: "top" | "tabs" }) {
  const path = usePathname();
  const isTabs = variant === "tabs";
  return (
    <nav aria-label="Main" className={isTabs ? styles.tabs : styles.nav}>
      {LINKS.map((l) => {
        const current = path === l.href || path.startsWith(`${l.href}/`);
        return (
          <Link key={l.href} href={l.href} className={isTabs ? styles.tab : styles.navLink} aria-current={current ? "page" : undefined}>
            <span className={styles.tabIcon}>
              <Icon paths={l.icon} />
            </span>
            <span className={styles.tabLabel}>{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
