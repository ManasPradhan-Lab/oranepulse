import "server-only";
// Saving uploaded files as vault documents (new document or new version). Used by the Documents screen and by
// Requirements (FRD PDF, solution / sign-off / training documents) and Deliverables (evidence).
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { nextRef } from "@/lib/refs";
import { MAX_UPLOAD_BYTES, deleteFile, putFile } from "@/lib/storage";

const MIME: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  txt: "text/plain", csv: "text/csv", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  vsdx: "application/vnd.ms-visio.drawing", zip: "application/zip", msg: "application/vnd.ms-outlook", eml: "message/rfc822",
};
export const ACCEPT = Object.keys(MIME).map((e) => "." + e).join(",");

/** Checks an uploaded file; returns an error message for the user, or null. */
export function checkUpload(file: unknown): string | null {
  if (!(file instanceof File) || file.size === 0) return "Choose a file to upload.";
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 50 MB.";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!MIME[ext]) return `Files of type .${ext || "?"} are not accepted. Use PDF, Office, image, text, CSV, ZIP or email files.`;
  return null;
}

/** Folder by path under a vault root, created when missing, e.g. ["Requirements", "PS"]. */
export async function ensureFolder(programId: string, vault: string, names: string[]): Promise<string | null> {
  let parentId: string | null = null;
  for (const name of names) {
    const found: { id: string } | null = await db.docFolder.findFirst({ where: { programId, vault, parentId, name }, select: { id: true } });
    parentId = found ? found.id : (await db.docFolder.create({ data: { programId, vault, parentId, name } })).id;
  }
  return parentId;
}

type Save = {
  programId: string; userId: string; file: File; note?: string | null;
  /** New version of this document; otherwise a new document is created from the fields below. */
  documentId?: string | null;
  vault?: string; folderId?: string | null; title?: string | null; kind?: string | null; linkedType?: string | null; linkedId?: string | null;
  /** Extra writes in the same transaction (e.g. set Frd.documentId). */
  after?: (tx: Prisma.TransactionClient, documentId: string) => Promise<unknown>;
};

/** Stores the file, then records the document and its version in one transaction (the file is removed if that fails). */
export async function saveDocument(s: Save) {
  const ext = s.file.name.split(".").pop()?.toLowerCase() ?? "";
  const stored = await putFile(`${s.programId}/docs`, s.file.name, Buffer.from(await s.file.arrayBuffer()));
  try {
    return await db.$transaction(async (tx) => {
      let docId = s.documentId ?? null;
      let version = 1;
      if (docId) {
        const d = await tx.document.update({ where: { id: docId }, data: { currentVersion: { increment: 1 } } });
        if (d.programId !== s.programId) throw new Error("Not allowed");
        version = d.currentVersion;
      } else {
        const d = await tx.document.create({
          data: {
            ref: await nextRef(tx, s.programId, "DOC"), programId: s.programId, vault: s.vault ?? "PROJECT", folderId: s.folderId ?? null,
            title: (s.title?.trim() || s.file.name).slice(0, 200), kind: s.kind ?? null, linkedType: s.linkedType ?? null, linkedId: s.linkedId ?? null,
            currentVersion: 1, createdById: s.userId,
          },
        });
        docId = d.id;
      }
      await tx.documentVersion.create({
        data: {
          documentId: docId, version, storageKey: stored.key, fileName: s.file.name.slice(0, 200), mime: MIME[ext], size: stored.size,
          sha256: stored.sha256, note: s.note?.trim() || null, uploadedById: s.userId,
        },
      });
      if (s.after) await s.after(tx, docId);
      return { documentId: docId, version };
    });
  } catch (e) {
    await deleteFile(stored.key);
    throw e;
  }
}

/** Ids of folders that are internal (hidden from customers), including every folder below an internal one. */
export function internalFolderIds(folders: { id: string; parentId: string | null; internal: boolean }[]): Set<string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out = new Set<string>();
  for (const f of folders) {
    let x: typeof f | undefined = f;
    const seen = new Set<string>();
    while (x && !seen.has(x.id)) {
      seen.add(x.id);
      if (x.internal) { out.add(f.id); break; }
      x = x.parentId ? byId.get(x.parentId) : undefined;
    }
  }
  return out;
}

/** Is this document visible to the role? (vault rights + internal folders for customers) */
export async function docVisible(doc: { programId: string; vault: string; folderId: string | null }, may: { customer: boolean; settings: { hideInternalFolders: boolean }; docs: { view: boolean; finView: boolean } }) {
  if (doc.vault === "FINANCIAL" ? !may.docs.finView : !may.docs.view) return false;
  if (!may.customer || !may.settings.hideInternalFolders || !doc.folderId) return true;
  const folders = await db.docFolder.findMany({ where: { programId: doc.programId }, select: { id: true, parentId: true, internal: true } });
  return !internalFolderIds(folders).has(doc.folderId);
}
