// Pulse service worker: makes the app installable (PWA) and shows Firebase Cloud Messaging push alerts.
// The server sends data-only messages {title, body, url} (src/lib/push.ts); this worker displays them and opens the
// url on click. Setup: docs/firebase-push.md.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// No fetch handler: Chrome no longer needs one to install a PWA, and an empty one only slows every page load.

self.addEventListener("push", (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { body: e.data && e.data.text() }; }
  const d = p.data || p.notification || p;
  e.waitUntil(self.registration.showNotification(d.title || "Orane Pulse", {
    body: d.body || "", icon: "/icon-192.png", badge: "/icon.png", data: { url: d.url || "/" }, tag: d.tag,
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url === url && "focus" in c) return c.focus();
    return self.clients.openWindow(url);
  })());
});
