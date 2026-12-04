"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { SEEN_EVENT, seenAt } from "../lib/seen";
import styles from "./AppShell.module.css";

/* The five places in the app, each an icon and a plain word. Settings opens from the avatar on Today. */
export const LINKS = [
  { href: "/today", label: "Today", icon: ["M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 2.5v2", "M12 19.5v2", "M4.6 4.6l1.4 1.4", "M18 18l1.4 1.4", "M2.5 12h2", "M19.5 12h2", "M4.6 19.4 6 18", "M18 6l1.4-1.4"] },
  { href: "/alerts", label: "Alerts", icon: ["M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z", "M10 20.5a2.2 2.2 0 0 0 4 0"] },
  { href: "/courses", label: "Courses", icon: ["M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5Z", "M20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0Z"] },
  { href: "/exams", label: "Exams", icon: ["M12 4 3 8.5 12 13l9-4.5Z", "M6.5 10.5V15c3 2.5 8 2.5 11 0v-4.5", "M21 8.5V14"] },
  { href: "/attendance", label: "Attendance", icon: ["M4.5 6.5h15v13h-15Z", "M4.5 10.5h15", "M8.5 4v4", "M15.5 4v4", "M9 15l2 2 4-4"] },
] as const;

function Icon({ paths }: { paths: readonly string[] }) {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Whether there are alerts newer than the last "Mark read" in this browser. Uses the existing alerts API. */
function useUnread(): boolean {
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    let newest = 0;
    const update = () => setUnread(newest > seenAt());
    const load = async () => {
      try {
        const res = await fetch("/api/alerts", { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) return;
        const page = (await res.json()) as { alerts: { createdAt: string }[] };
        newest = page.alerts[0] ? Date.parse(page.alerts[0].createdAt) : 0;
        update();
      } catch {
        // Offline: no dot.
      }
    };
    void load();
    const onShow = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener(SEEN_EVENT, update);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener(SEEN_EVENT, update);
    };
  }, []);
  return unread;
}

/** The floating frosted tab bar. */
export function NavLinks() {
  const path = usePathname();
  const unread = useUnread();
  return (
    <nav aria-label="Main" className={styles.tabs}>
      {LINKS.map((l) => {
        const current = path === l.href || path.startsWith(`${l.href}/`);
        const dot = l.href === "/alerts" && unread && !current;
        return (
          <Link key={l.href} href={l.href} className={styles.tab} aria-current={current ? "page" : undefined}>
            <span className={styles.tabIcon}>
              <Icon paths={l.icon} />
              {dot && <span className={styles.dot} aria-label="New alerts" />}
            </span>
            <span className={styles.tabLabel}>{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
