// Heartbeat from the Team button (every minute while a Pulse tab is open).
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

export async function POST() {
  const user = await requireUser();
  await db.presence.upsert({ where: { userId: user.id }, update: { lastSeen: new Date() }, create: { userId: user.id } });
  return new Response(null, { status: 204 });
}
