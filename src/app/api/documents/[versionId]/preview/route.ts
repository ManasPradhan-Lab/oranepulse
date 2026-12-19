// HTML preview (Word, Excel, CSV, text) or print page (images) of one version of a vault document, after the
// same permission check as the download route. Scripts are blocked by the response's CSP.
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, roleIn } from "@/lib/permissions";
import { getFile } from "@/lib/storage";
import { audit } from "@/lib/audit";
import { deliveryRights } from "@/server/delivery/rights";
import { settingsOf } from "@/server/delivery/context";
import { docVisible } from "@/server/delivery/docstore";
import { PREVIEW_HEADERS, previewHtml, previewKind } from "@/server/delivery/docpreview";

export async function GET(_req: Request, ctx: { params: Promise<{ versionId: string }> }) {
  const user = await requireUser();
  const id = (await ctx.params).versionId;
  const v = await db.documentVersion.findUnique({ where: { id }, include: { document: true } });
  const role = v && canOpenProgram(user, v.document.programId) ? roleIn(user, v.document.programId) : null;
  if (!v || !role || !(await docVisible(v.document, deliveryRights(role, await settingsOf(v.document.programId))))) return new Response("Not found", { status: 404 });
  const kind = previewKind(v.fileName, v.mime);
  if (kind !== "html" && kind !== "image") return new Response("No preview for this file type.", { status: 415 });
  const data = kind === "image" ? Buffer.alloc(0) : await getFile(v.storageKey).catch(() => null);
  if (!data) return new Response("The file is missing from storage.", { status: 410 });
  // Same rule as the file route: every open of a Financial Vault file is logged.
  if (v.document.vault === "FINANCIAL")
    await audit("DOCUMENT_DOWNLOADED", { userId: user.id, entity: "Document", entityId: v.documentId, detail: { ref: v.document.ref, version: v.version, preview: true } });
  return new Response(await previewHtml(v.fileName, data, `/api/documents/${v.id}?inline=1`), { headers: PREVIEW_HEADERS });
}
