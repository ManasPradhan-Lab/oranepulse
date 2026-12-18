import "server-only";
// One call for every alert in the app: writes the Notifications inbox row and pushes to the person's devices.
// Other modules: `await notify([userId], { title, body, url, kind })`. Never throws.
import { db } from "./db";
import { notifyUser, type Alert } from "./push";

export async function notify(userIds: (string | null | undefined)[], alert: Alert & { kind?: string }, opts: { except?: string } = {}) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x && x !== opts.except))];
  if (!ids.length) return;
  try {
    await db.notification.createMany({
      data: ids.map((userId) => ({ userId, title: alert.title.slice(0, 200), body: alert.body?.slice(0, 1000), url: alert.url, kind: alert.kind ?? "INFO" })),
    });
    await Promise.all(ids.map((id) => notifyUser(id, alert)));
  } catch (e) {
    console.error("[notify] failed", e);
  }
}
