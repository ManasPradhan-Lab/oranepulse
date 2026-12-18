// Saves (POST) or removes (DELETE) this browser's Firebase Cloud Messaging token for the signed-in user.
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

const Body = z.object({ token: z.string().min(20).max(4096) });

export async function POST(req: Request) {
  const user = await requireUser();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ ok: false }, { status: 400 });
  await db.pushToken.upsert({ where: { token: p.data.token }, update: { userId: user.id }, create: { token: p.data.token, userId: user.id } });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await requireUser();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ ok: false }, { status: 400 });
  await db.pushToken.deleteMany({ where: { token: p.data.token, userId: user.id } });
  return Response.json({ ok: true });
}
