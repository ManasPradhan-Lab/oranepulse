// Pulse service worker: makes the app installable (PWA). Firebase Cloud Messaging push handling is added here
// once the Firebase project keys are configured (see docs/firebase-push.md).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
