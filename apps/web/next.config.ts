import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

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
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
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
