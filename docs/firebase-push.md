# Push alerts with Firebase Cloud Messaging

1. Create a Firebase project and add a Web app. Enable Cloud Messaging and create a Web Push (VAPID) key.
2. Put these in `.env` (never commit them): `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (service account, server side) and `NEXT_PUBLIC_FIREBASE_CONFIG` + `NEXT_PUBLIC_FIREBASE_VAPID_KEY` (browser side).
3. The browser asks permission, gets an FCM token and saves it to `PushToken`. `src/lib/push.ts` sends to a user's tokens.
4. iPhone: web push works only after "Add to Home Screen" (iOS 16.4+), which the PWA manifest supports.
