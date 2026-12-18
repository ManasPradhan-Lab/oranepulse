import "server-only";
// Push alerts through Firebase Cloud Messaging (Manas, 18 Dec), HTTP v1 API. Keys live in env vars only:
// FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (service account). No firebase-admin dependency:
// the OAuth token is a service-account JWT signed with jose. Until FIREBASE_* is set this logs instead of sending.
import { importPKCS8, SignJWT } from "jose";
import { db } from "./db";

export type Alert = { title: string; body: string; url?: string };

let cached: { token: string; until: number } | null = null;

async function accessToken() {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const email = process.env.FIREBASE_CLIENT_EMAIL!;
  const key = await importPKCS8((process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"), "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(email).setSubject(email).setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now).setExpirationTime(now + 3600).sign(key);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!r.ok) throw new Error(`FCM auth failed: ${r.status}`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

export const pushConfigured = () =>
  !!(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);

/** Sends to every device of the user. Tokens FCM reports as gone are deleted. Never throws. */
export async function notifyUser(userId: string, alert: Alert) {
  const tokens = await db.pushToken.findMany({ where: { userId } });
  if (!pushConfigured() || !tokens.length) {
    console.info(`[push:dry-run] ${userId}: ${alert.title}`);
    return { sent: 0 };
  }
  let sent = 0;
  try {
    const bearer = await accessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${process.env.FIREBASE_PROJECT_ID}/messages:send`;
    for (const t of tokens) {
      // Data-only message: public/sw.js shows it, so the look is the same on every browser.
      const r = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token: t.token, webpush: { data: { title: alert.title, body: alert.body, url: alert.url ?? "/" } } } }),
      });
      if (r.ok) sent++;
      else if (r.status === 404 || r.status === 400) await db.pushToken.delete({ where: { token: t.token } }).catch(() => {});
      else console.warn(`[push] FCM ${r.status} for ${userId}`);
    }
  } catch (e) {
    console.error("[push] failed", e);
  }
  return { sent };
}
