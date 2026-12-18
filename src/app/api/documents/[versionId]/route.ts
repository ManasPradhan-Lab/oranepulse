// Download or preview (?inline=1) one version of a vault document, after the permission check.
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, roleIn } from "@/lib/permissions";
import { fileHeaders, getFile } from "@/lib/storage";
import { audit } from "@/lib/audit";
import { deliveryRights } from "@/server/delivery/rights";
import { settingsOf } from "@/server/delivery/context";
import { docVisible } from "@/server/delivery/docstore";

export async function GET(req: Request, ctx: { params: Promise<{ versionId: string }> }) {
  const user = await requireUser();
  const v = await db.documentVersion.findUnique({ where: { id: (await ctx.params).versionId }, include: { document: true } });
  const role = v && canOpenProgram(user, v.document.programId) ? roleIn(user, v.document.programId) : null;
  if (!v || !role || !(await docVisible(v.document, deliveryRights(role, await settingsOf(v.document.programId))))) return new Response("Not found", { status: 404 });
  const data = await getFile(v.storageKey).catch(() => null);
  if (!data) return new Response("The file is missing from storage.", { status: 410 });
  const inline = new URL(req.url).searchParams.get("inline") === "1";
  if (!inline || v.document.vault === "FINANCIAL")
    await audit("DOCUMENT_DOWNLOADED", { userId: user.id, entity: "Document", entityId: v.documentId, detail: { ref: v.document.ref, version: v.version } });
  return new Response(new Uint8Array(data), { headers: fileHeaders(v.fileName, v.mime, data.byteLength, inline) });
}
