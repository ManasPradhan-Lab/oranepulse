"use server";
// Documents (project vault and financial vault): folders, uploads, new versions, moves, deletes.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSetting } from "@/lib/settings";
import { deleteFile } from "@/lib/storage";
import { back, programAction } from "./context";
import { canWriteDoc } from "./rights";
import { checkUpload, saveDocument } from "./docstore";
import { parseTags } from "@/lib/tags";
import { attachTags, ensureTags } from "@/server/tags/data";

const VAULT = z.enum(["PROJECT", "FINANCIAL"]);
const opt = z.string().optional().transform((s) => (s ? s : null));
const page = (code: string, q = "") => `/programs/${code}/documents${q}`;

/**
 * The optional Stream, Module and Milestone of a document (Manas 19 Dec), checked against the program. Picking a module
 * fills in its stream; a stream that doesn't match the module is replaced by the module's own.
 */
async function placeOf(programId: string, v: { streamId: string | null; moduleId: string | null; milestoneId: string | null }) {
  let streamId = v.streamId;
  if (v.moduleId) {
    const m = await db.module.findUnique({ where: { id: v.moduleId }, select: { streamId: true, stream: { select: { programId: true } } } });
    if (!m || m.stream.programId !== programId) throw new Error("Module not found");
    streamId = m.streamId;
  }
  if (streamId && !v.moduleId) {
    const st = await db.stream.findUnique({ where: { id: streamId }, select: { programId: true } });
    if (!st || st.programId !== programId) throw new Error("Stream not found");
  }
  if (v.milestoneId) {
    const ms = await db.milestone.findUnique({ where: { id: v.milestoneId }, select: { programId: true } });
    if (!ms || ms.programId !== programId) throw new Error("Milestone not found");
  }
  return { streamId, moduleId: v.moduleId, milestoneId: v.milestoneId };
}

export async function createFolder(form: FormData) {
  const v = z.object({ programId: z.string(), vault: VAULT, parentId: opt, name: z.string().trim().min(1).max(120), internal: z.string().optional() })
    .parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!canWriteDoc(may, v.vault, false)) throw new Error("Not allowed");
  if (v.parentId) {
    const p = await db.docFolder.findUnique({ where: { id: v.parentId } });
    if (!p || p.programId !== program.id || p.vault !== v.vault) throw new Error("Folder not found");
  }
  if (await db.docFolder.findFirst({ where: { programId: program.id, vault: v.vault, parentId: v.parentId, name: v.name } }))
    back(page(program.code, `?folder=${v.parentId ?? ""}&vault=${v.vault}`), { e: "A folder with that name is already here." });
  const f = await db.docFolder.create({ data: { programId: program.id, vault: v.vault, parentId: v.parentId, name: v.name, internal: v.internal === "on" && !may.customer } });
  await audit("FOLDER_CREATED", { userId: user.id, entity: "DocFolder", entityId: f.id, detail: { name: f.name } });
  revalidatePath(page(program.code));
  back(page(program.code, `?folder=${f.id}`), { ok: "Folder created." });
}

export async function updateFolder(form: FormData) {
  const v = z.object({ id: z.string(), name: z.string().trim().min(1).max(120), internal: z.string().optional() }).parse(Object.fromEntries(form));
  const f = await db.docFolder.findUniqueOrThrow({ where: { id: v.id } });
  const { program, may } = await programAction(f.programId);
  if (!canWriteDoc(may, f.vault, false) || may.customer) throw new Error("Not allowed");
  await db.docFolder.update({ where: { id: f.id }, data: { name: v.name, internal: v.internal === "on" } });
  back(page(program.code, `?folder=${f.id}`), { ok: "Folder saved." });
}

export async function deleteFolder(form: FormData) {
  const id = z.string().parse(form.get("id"));
  const f = await db.docFolder.findUniqueOrThrow({ where: { id }, include: { _count: { select: { documents: true, children: true } } } });
  const { program, may, user } = await programAction(f.programId);
  if (!canWriteDoc(may, f.vault, false)) throw new Error("Not allowed");
  if (f._count.documents || f._count.children) back(page(program.code, `?folder=${f.id}`), { e: "Only an empty folder can be deleted. Move or delete what is in it first." });
  await db.docFolder.delete({ where: { id } });
  await audit("FOLDER_DELETED", { userId: user.id, entity: "DocFolder", entityId: id, detail: { name: f.name } });
  back(page(program.code, f.parentId ? `?folder=${f.parentId}` : ""), { ok: "Folder deleted." });
}

/** New document (programId, vault, folderId, title) or a new version of one (documentId). */
export async function uploadDocument(form: FormData) {
  const v = z.object({ programId: z.string(), vault: VAULT.default("PROJECT"), folderId: opt, title: opt, kind: opt, documentId: opt, note: opt, streamId: opt, moduleId: opt, milestoneId: opt, tags: opt })
    .parse(Object.fromEntries([...form].filter(([, x]) => typeof x === "string")));
  const { program, may, user } = await programAction(v.programId);
  const file = form.get("file");
  const err = checkUpload(file);
  let vault: string = v.vault;
  if (v.documentId) {
    const d = await db.document.findUniqueOrThrow({ where: { id: v.documentId } });
    if (d.programId !== program.id || !canWriteDoc(may, d.vault, d.createdById === user.id)) throw new Error("Not allowed");
    vault = d.vault;
    if (err) back(page(program.code, `?doc=${d.id}`), { e: err });
  } else {
    if (!canWriteDoc(may, vault, true)) throw new Error("Not allowed");
    if (v.folderId) {
      const f = await db.docFolder.findUnique({ where: { id: v.folderId } });
      if (!f || f.programId !== program.id || f.vault !== vault) throw new Error("Folder not found");
    }
    if (err) back(page(program.code, `?folder=${v.folderId ?? ""}&vault=${vault}`), { e: err });
  }
  const place = v.documentId ? null : await placeOf(program.id, v);
  const r = await saveDocument({
    programId: program.id, userId: user.id, file: file as File, note: v.note, documentId: v.documentId, vault, folderId: v.folderId, title: v.title, kind: v.kind,
    after: place ? async (tx, id) => { await tx.document.update({ where: { id }, data: place }); } : undefined,
  });
  await audit("DOCUMENT_UPLOADED", { userId: user.id, entity: "Document", entityId: r.documentId, detail: { version: r.version, vault } });
  // Tags typed at upload: anyone who may upload may tag (customers only when the program allows it).
  const labels = parseTags(v.tags);
  let tagNote = "";
  if (labels.length && !v.documentId && (!may.customer || (await getSetting(program.id, "tags.customersCanTag")))) {
    const { tags, retired } = await ensureTags(labels, user.id);
    const added = await attachTags("DOCUMENT", r.documentId, tags, user.id);
    if (added.length) await audit("DOCUMENT_TAGS_UPDATED", { userId: user.id, entity: "Document", entityId: r.documentId, detail: { added } });
    if (retired.length) tagNote = ` Not tagged ${retired.join(", ")}: retired by Admin.`;
  }
  revalidatePath(page(program.code));
  back(page(program.code, `?doc=${r.documentId}`), { ok: (r.version > 1 ? `Version ${r.version} uploaded.` : "Document uploaded.") + tagNote });
}

export async function updateDocument(form: FormData) {
  const v = z.object({ id: z.string(), title: z.string().trim().min(1).max(200), folderId: opt, kind: opt, streamId: opt, moduleId: opt, milestoneId: opt }).parse(Object.fromEntries(form));
  const d = await db.document.findUniqueOrThrow({ where: { id: v.id } });
  const { program, may, user } = await programAction(d.programId);
  if (!canWriteDoc(may, d.vault, d.createdById === user.id)) throw new Error("Not allowed");
  if (v.folderId) {
    const f = await db.docFolder.findUnique({ where: { id: v.folderId } });
    if (!f || f.programId !== program.id || f.vault !== d.vault) throw new Error("Folder not found");
  }
  const place = await placeOf(program.id, v);
  await db.document.update({ where: { id: d.id }, data: { title: v.title, folderId: v.folderId, kind: v.kind, ...place } });
  const changed = (["title", "folderId", "kind", "streamId", "moduleId", "milestoneId"] as const)
    .filter((k) => (k in place ? place[k as keyof typeof place] : v[k as "title" | "folderId" | "kind"]) !== d[k]);
  if (changed.length) await audit("DOCUMENT_UPDATED", { userId: user.id, entity: "Document", entityId: d.id, detail: { changed } });
  back(page(program.code, `?doc=${d.id}`), { ok: "Saved." });
}

export async function deleteDocument(form: FormData) {
  const id = z.string().parse(form.get("id"));
  const d = await db.document.findUniqueOrThrow({ where: { id }, include: { versions: true } });
  const { program, may, user } = await programAction(d.programId);
  if (!canWriteDoc(may, d.vault, false)) throw new Error("Not allowed"); // full editors only: delete removes every version
  await db.document.delete({ where: { id } });
  for (const x of d.versions) await deleteFile(x.storageKey);
  await audit("DOCUMENT_DELETED", { userId: user.id, entity: "Document", entityId: id, detail: { ref: d.ref, title: d.title, versions: d.versions.length } });
  revalidatePath(page(program.code));
  back(page(program.code, d.folderId ? `?folder=${d.folderId}` : ""), { ok: `${d.ref ?? "Document"} deleted.` });
}
