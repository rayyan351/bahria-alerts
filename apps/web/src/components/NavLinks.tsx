"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./AppShell.module.css";

/* The four places in the app, each an icon and a plain word. Settings sits apart, in the top bar. */
export const LINKS = [
  { href: "/today", label: "Today", icon: ["M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 2.5v2", "M12 19.5v2", "M4.6 4.6l1.4 1.4", "M18 18l1.4 1.4", "M2.5 12h2", "M19.5 12h2", "M4.6 19.4 6 18", "M18 6l1.4-1.4"] },
  { href: "/alerts", label: "Alerts", icon: ["M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z", "M10 20.5a2.2 2.2 0 0 0 4 0"] },
  { href: "/courses", label: "Courses", icon: ["M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5Z", "M20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0Z"] },
  { href: "/attendance", label: "Attendance", icon: ["M4.5 6.5h15v13h-15Z", "M4.5 10.5h15", "M8.5 4v4", "M15.5 4v4", "M9 15l2 2 4-4"] },
] as const;

const GEAR = [
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
];

function Icon({ paths, size = 24 }: { paths: readonly string[]; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

const isCurrent = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** `top`: links in the bar (big screens). `tabs`: the floating tab bar (phones). */
export function NavLinks({ variant }: { variant: "top" | "tabs" }) {
  const path = usePathname();
  const isTabs = variant === "tabs";
  return (
    <nav aria-label="Main" className={isTabs ? styles.tabs : styles.nav}>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={isTabs ? styles.tab : styles.navLink} aria-current={isCurrent(path, l.href) ? "page" : undefined}>
          <span className={styles.tabIcon}>
            <Icon paths={l.icon} size={isTabs ? 24 : 20} />
          </span>
          <span className={styles.tabLabel}>{l.label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Settings: a gear in the top bar, named for screen readers and in a tooltip. */
export function SettingsLink() {
  const path = usePathname();
  return (
    <Link href="/settings" className={styles.gear} aria-label="Settings" title="Settings" aria-current={isCurrent(path, "/settings") ? "page" : undefined}>
      <Icon paths={GEAR} size={22} />
    </Link>
  );
}
