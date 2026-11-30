import type { MetadataRoute } from "next";

/* Makes the site installable. On iPhone this is what "Add to Home Screen" uses, and push needs it. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Bahria Alerts",
    short_name: "Bahria Alerts",
    description: "Notifications for the Bahria LMS and CMS: assignments, deadlines, attendance, results.",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#111114",
    theme_color: "#111114",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
