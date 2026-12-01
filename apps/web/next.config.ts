import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const dev = process.env.NODE_ENV !== "production";

/*
 * Everything comes from our own origin: fonts are self-hosted by next/font, icons are in public/,
 * web push subscribes through the browser (no fetch to the push service), and the service worker is
 * /sw.js. 'unsafe-inline' scripts are Next's inline bootstrap. Development alone adds what hot reload
 * needs ('unsafe-eval', a ws: connection) and same-origin framing for the device-preview page.
 */
const csp = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "font-src 'self' data:",
  `frame-ancestors ${dev ? "'self'" : "'none'"}`,
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  // The workspace packages ship TypeScript source.
  transpilePackages: ["@bahria-alerts/core", "@bahria-alerts/db", "@bahria-alerts/portal-client", "@bahria-alerts/vault"],
  outputFileTracingRoot: root,
  poweredByHeader: false,
  agentRules: false,
  // The repo uses Node's ESM convention (`import "./x.js"` for x.ts), which Turbopack can't resolve,
  // so the app builds with webpack (`--webpack` in package.json) and this alias.
  webpack(config) {
    config.resolve ??= {};
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] };
    return config;
  },
  // The Android app is a GitHub release asset (apps/android/README.md), not a file in this deploy, so a
  // build from GitHub (where the APK isn't committed) still serves it. Temporary, so phones never cache
  // an old release.
  async redirects() {
    return [
      {
        source: "/downloads/bahria-alerts.apk",
        destination: "https://github.com/rayyan351/bahria-alerts/releases/latest/download/bahria-alerts.apk",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          // Development allows same-origin framing for the device-preview page; production never frames.
          { key: "X-Frame-Options", value: process.env.NODE_ENV === "production" ? "DENY" : "SAMEORIGIN" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      // The service worker must never be cached, or a fix to it would take days to reach phones.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Service-Worker-Allowed", value: "/" }] },
    ];
  },
};

export default config;
