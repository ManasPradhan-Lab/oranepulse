// Pulse service worker: makes the app installable (PWA) and shows Firebase Cloud Messaging push alerts.
// The server sends data-only messages {title, body, url} (src/lib/push.ts); this worker displays them and opens the
// url on click. Setup: docs/firebase-push.md.
// Offline: pages always come from the network (live data, permissions); when there is none, a cached offline page shows.
// Static icons are cached so the installed app opens with its icon. Nothing private is ever cached.
const CACHE = "pulse-shell-v2";
const SHELL = ["/offline.html", "/icon-192.png", "/icon-512.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).catch(async () => (await caches.match("/offline.html")) || Response.error()));
  } else if (SHELL.includes(new URL(r.url).pathname)) {
    e.respondWith(caches.match(r).then((hit) => hit || fetch(r)));
  }
});

self.addEventListener("push", (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { body: e.data && e.data.text() }; }
  const d = p.data || p.notification || p;
  e.waitUntil(self.registration.showNotification(d.title || "Orane Pulse", {
    body: d.body || "", icon: "/icon.png", badge: "/icon.png", data: { url: d.url || "/" }, tag: d.tag,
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
