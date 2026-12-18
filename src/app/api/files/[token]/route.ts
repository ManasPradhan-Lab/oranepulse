// Signed download link from src/lib/storage.ts signedUrl(). The caller checked permission when it signed the link.
import { getFile, readSignedToken, fileHeaders } from "@/lib/storage";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const t = await readSignedToken((await ctx.params).token);
  if (!t) return new Response("Link expired", { status: 403 });
  const data = await getFile(t.key).catch(() => null);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: fileHeaders(t.fileName, t.mime, data.byteLength, true) });
}
