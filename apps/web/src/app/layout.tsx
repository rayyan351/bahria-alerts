import type { Metadata, Viewport } from "next";
import { Archivo, Kalam } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Self-hosted at build time: no requests to Google from students' phones.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });
const kalam = Kalam({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-kalam", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Bahria Alerts", template: "%s | Bahria Alerts" },
  description: "Your LMS doesn't send notifications. Bahria Alerts checks it every 30 minutes and tells your phone when something changes.",
  applicationName: "Bahria Alerts",
  appleWebApp: { capable: true, title: "Bahria Alerts", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#f4f6fb",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${kalam.variable}`}>
      <body>{children}</body>
    </html>
  );
}
