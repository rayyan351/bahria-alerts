/*
 * Bahria Alerts service worker: shows the checker's push notifications and opens the app on tap.
 * The payload is { title, body, url } (apps/worker/src/notifier/deliver.ts). Kept tiny and
 * dependency-free; it is served with no caching so fixes reach phones at once.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = { title: "Bahria Alerts", body: "Something changed on the LMS.", url: "/alerts" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    // A malformed payload still shows a generic notification rather than nothing.
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      data: { url: data.url },
      // No shared tag on purpose: a later notification must never silently replace an unread one.
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/alerts", self.location.origin).href;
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
