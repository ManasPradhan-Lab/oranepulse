// A user's profile photo, for any signed-in user (the proxy and requireUser both require a session).
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getFile } from "@/lib/storage";
import { photoMime } from "@/lib/photo";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireUser();
  const u = await db.user.findUnique({ where: { id: decodeURIComponent((await ctx.params).id) }, select: { photoKey: true } });
  const data = u?.photoKey ? await getFile(u.photoKey).catch(() => null) : null;
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": photoMime(u!.photoKey!), "Content-Length": String(data.byteLength), "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400", "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
