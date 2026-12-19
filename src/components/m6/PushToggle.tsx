"use client";
// "Turn On Push Alerts" for this browser. Uses the Firebase JS SDK only to get the FCM token; our own /sw.js shows alerts.
// Browser config is public by design (NEXT_PUBLIC_FIREBASE_CONFIG JSON + NEXT_PUBLIC_FIREBASE_VAPID_KEY); the
// server credentials stay in FIREBASE_* on the server.
import { useState } from "react";

export function PushToggle() {
  const cfg = process.env.NEXT_PUBLIC_FIREBASE_CONFIG;
  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  const [msg, setMsg] = useState<string>("");
  if (!cfg || !vapidKey) return <p className="muted small">Push alerts to phones and browsers start once Firebase is set up (Admin, see docs/firebase-push.md). Alerts still arrive in this inbox.</p>;

  async function enable() {
    try {
      if (!("serviceWorker" in navigator) || !("Notification" in window)) { setMsg("This browser does not support push. On iPhone, add Pulse to the Home Screen first."); return; }
      if ((await Notification.requestPermission()) !== "granted") { setMsg("Alerts were blocked in the browser settings."); return; }
      await navigator.serviceWorker.register("/sw.js");
      // Push needs an active worker; a fresh registration is still installing, so wait for it.
      const reg = await navigator.serviceWorker.ready;
      const { initializeApp, getApps } = await import("firebase/app");
      const { getMessaging, getToken } = await import("firebase/messaging");
      const app = getApps()[0] ?? initializeApp(JSON.parse(cfg!));
      const token = await getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration: reg });
      const r = await fetch("/api/push/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      setMsg(r.ok ? "Push alerts are on for this device." : "Could not save this device. Try again.");
    } catch (e) {
      setMsg("Could not turn on push: " + (e instanceof Error ? e.message : "unknown error"));
    }
  }
  return (
    <div className="form-row">
      <button className="btn" onClick={enable}>Turn On Push Alerts on This Device</button>
      {msg && <span className="small muted">{msg}</span>}
    </div>
  );
}
