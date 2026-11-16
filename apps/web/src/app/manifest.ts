import type { MetadataRoute } from "next";

/* Makes the site installable. On iPhone this is what "Add to Home Screen" uses, and push needs it. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Bahria Alerts",
    short_name: "Bahria Alerts",
    description: "Notifications for the Bahria LMS and CMS: assignments, deadlines, attendance, results.",
    start_url: "/alerts",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f6fb",
    theme_color: "#f4f6fb",
    icons: [
      { src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
