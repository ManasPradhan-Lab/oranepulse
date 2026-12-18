import "server-only";
// Push alerts go through Firebase Cloud Messaging (Manas, 18 Dec). Keys live in env vars only.
// Until FIREBASE_* is set this logs instead of sending, so local dev works without Firebase.
import { db } from "./db";

export type Alert = { title: string; body: string; url?: string };

export async function notifyUser(userId: string, alert: Alert) {
  const tokens = await db.pushToken.findMany({ where: { userId } });
  if (!process.env.FIREBASE_PROJECT_ID || !tokens.length) {
    console.info(`[push:dry-run] ${userId}: ${alert.title}`);
    return { sent: 0 };
  }
  // TODO(push): send with firebase-admin messaging().sendEachForMulticast({ tokens, notification, webpush: { fcmOptions: { link } } })
  return { sent: 0 };
}
