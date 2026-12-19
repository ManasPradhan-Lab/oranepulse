# Push alerts with Firebase Cloud Messaging

Every alert in Pulse goes through `notify()` in `src/lib/notify.ts`: it writes a row in the person's Notifications inbox
(bell in the top bar, `/notifications`) and pushes it to their devices. Without Firebase keys the inbox still works
and the push is only logged (`[push:dry-run]`).

1. Create a Firebase project and add a **Web app**. In Project settings > Cloud Messaging, create a **Web Push certificate** (VAPID key).
2. Project settings > Service accounts > **Generate new private key**. From that JSON put these in `.env` (never commit them):
   `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (keep the `\n` escapes, in quotes).
3. Browser side (public by design, baked in at build time): `NEXT_PUBLIC_FIREBASE_CONFIG` = the web app config as one-line JSON
   (`{"apiKey":"…","authDomain":"…","projectId":"…","messagingSenderId":"…","appId":"…"}`) and `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.
4. Rebuild. Each person opens Notifications and clicks **Turn On Push Alerts on This Device**; the browser's FCM token is
   saved in `PushToken`. `src/lib/push.ts` sends data-only messages with the FCM HTTP v1 API (service-account JWT, no
   firebase-admin), and `public/sw.js` shows them and opens the record on click. Tokens FCM reports as gone are deleted.
5. iPhone: web push works only after "Add to Home Screen" (iOS 16.4+), which the PWA manifest supports.

Admin > System shows whether push, email, the vault key and https cookies are set.

Service worker and Install: browsers only run `/sw.js` on https or on `localhost` / `127.0.0.1`. Opening Pulse by the
Mac's network name or IP over plain http (for example `http://192.168.1.20:3000` from a phone) gives no service worker,
no Install and no push. That works once Pulse is hosted on https. If registration fails, the browser console shows
"Pulse service worker not registered" with the reason.
