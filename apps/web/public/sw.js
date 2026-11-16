/*
 * Bahria Alerts service worker: shows the checker's push notifications and opens the app on tap.
 * The payload is { title, body, url, actions? } (apps/worker/src/notifier/render.ts):
 * - url: where a tap opens, e.g. /alerts?a=<alert id> (the alerts page, scrolled to that alert);
 * - actions: at most one { action: "lms", title, url } button, e.g. "Submit on LMS". Android and
 *   desktop Chrome show it; iPhones don't, and their tap opens the alert, which has the same button.
 * Kept tiny and dependency-free; it is served with no caching so fixes reach phones at once.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const LMS_ORIGIN = "https://lms.bahria.edu.pk";

/** Only our own pages and the LMS are ever opened, whatever a payload says. */
function safeUrl(raw, fallback) {
  try {
    const u = new URL(raw, self.location.origin);
    if (u.origin === self.location.origin || u.origin === LMS_ORIGIN) return u.href;
  } catch {
    // fall through
  }
  return new URL(fallback, self.location.origin).href;
}

self.addEventListener("push", (event) => {
  let data = { title: "Bahria Alerts", body: "Something changed on the LMS.", url: "/alerts" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    // A malformed payload still shows a generic notification rather than nothing.
  }
  const actions = Array.isArray(data.actions) ? data.actions.filter((a) => a && a.action === "lms" && a.title && a.url).slice(0, 1) : [];
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon/192",
      data: { url: data.url, lms: actions[0] ? actions[0].url : null },
      actions: actions.map((a) => ({ action: a.action, title: a.title })),
      // No shared tag on purpose: a later notification must never silently replace an unread one.
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};

  // The button inside the notification goes straight to the LMS page.
  if (event.action === "lms" && data.lms) {
    event.waitUntil(self.clients.openWindow(safeUrl(data.lms, "/alerts")));
    return;
  }

  const target = safeUrl(data.url || "/alerts", "/alerts");
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of open) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) await client.navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
