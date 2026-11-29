import type { Metadata, Viewport } from "next";
import { DM_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Self-hosted at build time: no requests to Google from students' phones.
const dmSans = DM_Sans({ subsets: ["latin"], axes: ["opsz"], variable: "--font-dm-sans", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Bahria Alerts", template: "%s | Bahria Alerts" },
  description: "Your LMS doesn't send notifications. Bahria Alerts checks it every 30 minutes and tells your phone when something changes.",
  applicationName: "Bahria Alerts",
  appleWebApp: { capable: true, title: "Bahria Alerts", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#f4f4f1",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={dmSans.variable}>
      <body>{children}</body>
    </html>
  );
}
