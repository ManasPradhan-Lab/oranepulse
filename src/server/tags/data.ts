import "server-only";
// Tags: reading tags, who may tag a record, and creating tags on first use. Actions are in ./actions.ts.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canOpenProgram, canView, isCustomer, programScope, roleIn } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { cleanTag, tagKey, type TagChip, type TagEntity } from "@/lib/tags";
import { deliveryRights, canSeeVault } from "@/server/delivery/rights";
import { settingsOf } from "@/server/delivery/context";
import { internalFolderIds } from "@/server/delivery/docstore";

/** Active tags, in the Admin's order, for the "add a tag" suggestions. */
export async function tagOptions(): Promise<string[]> {
  return (await db.tag.findMany({ where: { active: true }, orderBy: [{ sort: "asc" }, { label: "asc" }], select: { label: true } })).map((t) => t.label);
}

/** Tags on each record, as chips (retired tags still show on the records that carry them). */
export async function tagsOf(entity: TagEntity, ids: string[]): Promise<Map<string, TagChip[]>> {
  const out = new Map<string, TagChip[]>();
  if (!ids.length) return out;
  const rows = entity === "TASK"
    ? (await db.taskTag.findMany({ where: { taskId: { in: ids } }, include: { tag: true } })).map((r) => ({ id: r.taskId, tag: r.tag }))
    : (await db.documentTag.findMany({ where: { documentId: { in: ids } }, include: { tag: true } })).map((r) => ({ id: r.documentId, tag: r.tag }));
  rows.sort((a, b) => a.tag.label.localeCompare(b.tag.label));
  for (const r of rows) {
    const list = out.get(r.id) ?? [];
    list.push({ id: r.tag.id, label: r.tag.label, active: r.tag.active });
    out.set(r.id, list);
  }
  return out;
}

export type RecordAccess = { programId: string; ref: string | null; canView: boolean; canTag: boolean };

/** May this user see the record, and add or remove its tags? Anyone who can see it may tag it; customer users only when the
 *  program's setting "tags.customersCanTag" is on. */
export async function recordAccess(user: CurrentUser, entity: TagEntity, id: string): Promise<RecordAccess | null> {
  if (entity === "TASK") {
    const t = await db.task.findUnique({ where: { id }, select: { ref: true, kind: true, module: { select: { stream: { select: { programId: true } } } } } });
    if (!t || t.kind === "SECTION") return null;
    const programId = t.module.stream.programId;
    const role = canOpenProgram(user, programId) ? roleIn(user, programId) : null;
    const view = !!role && canView(role, "PLAN");
    const tag = view && (!isCustomer(role!) || (await getSetting(programId, "tags.customersCanTag")));
    return { programId, ref: t.ref, canView: view, canTag: tag };
  }
  const d = await db.document.findUnique({ where: { id }, select: { ref: true, programId: true, vault: true, folderId: true } });
  if (!d) return null;
  const role = canOpenProgram(user, d.programId) ? roleIn(user, d.programId) : null;
  if (!role) return { programId: d.programId, ref: d.ref, canView: false, canTag: false };
  const may = deliveryRights(role, await settingsOf(d.programId));
  let view = canSeeVault(may, d.vault);
  if (view && d.folderId && may.customer && may.settings.hideInternalFolders) {
    const folders = await db.docFolder.findMany({ where: { programId: d.programId }, select: { id: true, parentId: true, internal: true } });
    view = !internalFolderIds(folders).has(d.folderId);
  }
  const tag = view && (!may.customer || (await getSetting(d.programId, "tags.customersCanTag")));
  return { programId: d.programId, ref: d.ref, canView: view, canTag: tag };
}

/**
 * The tags for these labels, creating new ones (anyone may add a new tag). A tag the Admin retired in Masters is not
 * offered again: those labels come back in `retired`.
 */
export async function ensureTags(labels: string[], userId: string): Promise<{ tags: { id: string; label: string }[]; retired: string[] }> {
  const clean = [...new Map(labels.map(cleanTag).filter(Boolean).map((l) => [l.toLowerCase(), l])).values()];
  if (!clean.length) return { tags: [], retired: [] };
  const found = await db.tag.findMany({ where: { key: { in: clean.map(tagKey) } } });
  const byKey = new Map(found.map((t) => [t.key, t]));
  const tags: { id: string; label: string }[] = [];
  const retired: string[] = [];
  for (const l of clean) {
    const t = byKey.get(tagKey(l));
    if (t && !t.active) { retired.push(t.label); continue; }
    if (t) { tags.push(t); continue; }
    const last = await db.tag.aggregate({ _max: { sort: true } });
    // upsert: two people adding the same new tag at once both end up with one tag.
    const n = await db.tag.upsert({ where: { key: tagKey(l) }, update: {}, create: { label: l, key: tagKey(l), createdById: userId, sort: (last._max.sort ?? 0) + 1 } });
    tags.push(n);
  }
  return { tags, retired };
}

/** Puts tags on a record (skips ones it already has). Returns the labels newly added. */
export async function attachTags(entity: TagEntity, id: string, tags: { id: string; label: string }[], userId: string): Promise<string[]> {
  if (!tags.length) return [];
  const have = new Set((entity === "TASK"
    ? await db.taskTag.findMany({ where: { taskId: id }, select: { tagId: true } })
    : await db.documentTag.findMany({ where: { documentId: id }, select: { tagId: true } })).map((r) => r.tagId));
  const fresh = tags.filter((t) => !have.has(t.id));
  if (!fresh.length) return [];
  if (entity === "TASK") await db.taskTag.createMany({ data: fresh.map((t) => ({ taskId: id, tagId: t.id, createdById: userId })), skipDuplicates: true });
  else await db.documentTag.createMany({ data: fresh.map((t) => ({ documentId: id, tagId: t.id, createdById: userId })), skipDuplicates: true });
  return fresh.map((t) => t.label);
}

/**
 * Details for a document list or preview pane: its tags and its Stream, Module and Milestone (each only when set).
 * The Explorer view (DocExplorer items' `tags` and `meta`) is filled from this.
 */
export async function docExtras(ids: string[]): Promise<Map<string, { tags: string[]; meta: { label: string; value: string }[] }>> {
  const out = new Map<string, { tags: string[]; meta: { label: string; value: string }[] }>();
  if (!ids.length) return out;
  const [docs, tags] = await Promise.all([
    db.document.findMany({
      where: { id: { in: ids } },
      select: { id: true, stream: { select: { name: true } }, module: { select: { code: true, name: true } }, milestone: { select: { code: true, name: true } } },
    }),
    tagsOf("DOCUMENT", ids),
  ]);
  for (const d of docs) {
    const meta: { label: string; value: string }[] = [];
    if (d.stream) meta.push({ label: "Stream", value: d.stream.name });
    if (d.module) meta.push({ label: "Module", value: `${d.module.code} · ${d.module.name}` });
    if (d.milestone) meta.push({ label: "Milestone", value: `${d.milestone.code} · ${d.milestone.name}` });
    out.set(d.id, { tags: (tags.get(d.id) ?? []).map((t) => t.label), meta });
  }
  return out;
}

// ---------------------------------------------------------------- tag search (/tags and ⌘K)
/** What this user may see, as Prisma filters: tasks in programs whose plan they can view; documents in the vaults they can
 *  open, without Internal folders for customers when the program hides them. Follows the top-bar program switcher. */
export async function tagScope(user: CurrentUser) {
  const scope = programScope(user);
  const programs = await db.program.findMany({ where: scope === "ALL" ? {} : { id: { in: scope } }, select: { id: true, code: true, number: true, name: true } });
  const taskPrograms: string[] = [];
  const docOr: Prisma.DocumentWhereInput[] = [];
  for (const p of programs) {
    const role = roleIn(user, p.id);
    if (!role) continue;
    if (canView(role, "PLAN")) taskPrograms.push(p.id);
    const may = deliveryRights(role, await settingsOf(p.id));
    const vaults = [may.docs.view && "PROJECT", may.docs.finView && "FINANCIAL"].filter(Boolean) as string[];
    if (!vaults.length) continue;
    let hidden: string[] = [];
    if (may.customer && may.settings.hideInternalFolders) {
      hidden = [...internalFolderIds(await db.docFolder.findMany({ where: { programId: p.id }, select: { id: true, parentId: true, internal: true } }))];
    }
    docOr.push({ programId: p.id, vault: { in: vaults }, ...(hidden.length ? { OR: [{ folderId: null }, { folderId: { notIn: hidden } }] } : {}) });
  }
  const task: Prisma.TaskWhereInput = { kind: "TASK", module: { stream: { programId: { in: taskPrograms } } } };
  const doc: Prisma.DocumentWhereInput = docOr.length ? { OR: docOr } : { id: "-" };
  return { programs, task, doc };
}

/** Tags in use within what the user can see, with counts, most used first. */
export async function tagCloud(user: CurrentUser, scope?: Awaited<ReturnType<typeof tagScope>>) {
  const s = scope ?? (await tagScope(user));
  const [t, d] = await Promise.all([
    db.taskTag.groupBy({ by: ["tagId"], where: { task: s.task }, _count: { _all: true } }),
    db.documentTag.groupBy({ by: ["tagId"], where: { document: s.doc }, _count: { _all: true } }),
  ]);
  const counts = new Map<string, { tasks: number; docs: number }>();
  for (const r of t) counts.set(r.tagId, { tasks: r._count._all, docs: 0 });
  for (const r of d) counts.set(r.tagId, { tasks: counts.get(r.tagId)?.tasks ?? 0, docs: r._count._all });
  const tags = await db.tag.findMany({ where: { id: { in: [...counts.keys()] } }, select: { id: true, label: true, active: true } });
  return tags.map((x) => ({ ...x, ...counts.get(x.id)! })).sort((a, b) => b.tasks + b.docs - (a.tasks + a.docs) || a.label.localeCompare(b.label));
}
