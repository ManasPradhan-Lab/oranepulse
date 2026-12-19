"use server";
// Tags: add or remove a tag on a task or document (anyone who can see it), and the Admin's tag list in Masters.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditLists } from "@/lib/masters";
import { cleanTag, parseTags, tagKey, type TagChip, type TagEntity } from "@/lib/tags";
import { attachTags, ensureTags, recordAccess, tagsOf } from "./data";

export type TagResult = { ok: boolean; tags: TagChip[]; error?: string };
const Entity = z.enum(["TASK", "DOCUMENT"]);
const MODEL: Record<TagEntity, string> = { TASK: "Task", DOCUMENT: "Document" };

async function current(entity: TagEntity, id: string) {
  return (await tagsOf(entity, [id])).get(id) ?? [];
}

/** Adds one or more tags (typed as "a, b") to a task or document, creating tags nobody has used yet. */
export async function addTags(entityIn: string, idIn: string, text: string): Promise<TagResult> {
  const user = await requireUser();
  const entity = Entity.parse(entityIn);
  const id = z.string().min(1).max(80).parse(idIn);
  const acc = await recordAccess(user, entity, id);
  if (!acc?.canTag) return { ok: false, tags: acc?.canView ? await current(entity, id) : [], error: "You can't change the tags here." };
  const labels = parseTags(z.string().max(500).parse(text));
  if (!labels.length) return { ok: false, tags: await current(entity, id), error: "Type a tag first." };
  const { tags, retired } = await ensureTags(labels, user.id);
  const added = await attachTags(entity, id, tags, user.id);
  if (added.length) {
    await audit(`${entity}_TAGS_UPDATED`, {
      userId: user.id, entity: MODEL[entity], entityId: id, programId: acc.programId, ref: acc.ref,
      summary: `added tag${added.length === 1 ? "" : "s"} ${added.join(", ")} to ${acc.ref ?? MODEL[entity].toLowerCase()}`, detail: { added },
    });
  }
  const error = retired.length ? `${retired.join(", ")} ${retired.length === 1 ? "was" : "were"} retired by Admin in Masters and can't be added.` : undefined;
  return { ok: !error, tags: await current(entity, id), error };
}

/** Takes a tag off a task or document. The tag itself stays in the list. */
export async function removeTag(entityIn: string, idIn: string, tagIdIn: string): Promise<TagResult> {
  const user = await requireUser();
  const entity = Entity.parse(entityIn);
  const id = z.string().min(1).max(80).parse(idIn);
  const tagId = z.string().min(1).max(40).parse(tagIdIn);
  const acc = await recordAccess(user, entity, id);
  if (!acc?.canTag) return { ok: false, tags: acc?.canView ? await current(entity, id) : [], error: "You can't change the tags here." };
  const tag = await db.tag.findUnique({ where: { id: tagId } });
  const n = entity === "TASK"
    ? (await db.taskTag.deleteMany({ where: { taskId: id, tagId } })).count
    : (await db.documentTag.deleteMany({ where: { documentId: id, tagId } })).count;
  if (n && tag) {
    await audit(`${entity}_TAGS_UPDATED`, {
      userId: user.id, entity: MODEL[entity], entityId: id, programId: acc.programId, ref: acc.ref,
      summary: `removed tag ${tag.label} from ${acc.ref ?? MODEL[entity].toLowerCase()}`, detail: { removed: [tag.label] },
    });
  }
  return { ok: true, tags: await current(entity, id) };
}

// ---------------------------------------------------------------- Masters › Tags (Admin)
export type TagSaveResult = { ok: boolean; errors: { row: number; message: string }[]; note?: string };
const Row = z.object({ id: z.string().max(60), label: z.string().max(300), active: z.boolean() });

/**
 * Saves the tag list from Masters. Renaming a tag renames it everywhere (records point at the tag). A removed tag that
 * records still carry is retired (inactive) instead, so it stays on them but is no longer offered.
 */
export async function saveTagMaster(input: unknown[]): Promise<TagSaveResult> {
  const user = await requireUser();
  if (!canEditLists(user.orgRole)) return { ok: false, errors: [{ row: -1, message: "Only Admin can change the tag list." }] };
  const rows = z.array(Row).max(5000).parse(input).map((r) => ({ ...r, label: cleanTag(r.label) }));
  const errors: TagSaveResult["errors"] = [];
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    if (!r.label) { errors.push({ row: i, message: "Tag is empty." }); return; }
    const k = tagKey(r.label);
    if (seen.has(k)) errors.push({ row: i, message: `Same as row ${seen.get(k)! + 1}.` });
    else seen.set(k, i);
  });
  if (errors.length) return { ok: false, errors };

  const existing = await db.tag.findMany({ include: { _count: { select: { tasks: true, documents: true } } } });
  const byId = new Map(existing.map((t) => [t.id, t]));
  const keep = new Set(rows.map((r) => r.id));
  const gone = existing.filter((t) => !keep.has(t.id));
  const used = (t: (typeof existing)[number]) => t._count.tasks + t._count.documents > 0;
  const retired = gone.filter(used);
  const renames: { from: string; to: string }[] = [];
  let added = 0;

  await db.$transaction(async (tx) => {
    // Free the keys first so a swap or a case change ("sap" → "SAP") never trips the unique key.
    for (const t of gone.filter((g) => !used(g))) await tx.tag.delete({ where: { id: t.id } });
    for (const t of existing.filter((e) => keep.has(e.id))) await tx.tag.update({ where: { id: t.id }, data: { key: `~${t.id}` } });
    for (const t of retired) await tx.tag.update({ where: { id: t.id }, data: { key: `~${t.id}`, active: false } });
    for (const [i, r] of rows.entries()) {
      const old = byId.get(r.id);
      if (old) {
        if (old.label !== r.label) renames.push({ from: old.label, to: r.label });
        await tx.tag.update({ where: { id: r.id }, data: { label: r.label, key: tagKey(r.label), active: r.active, sort: i } });
      } else {
        added++;
        await tx.tag.create({ data: { label: r.label, key: tagKey(r.label), active: r.active, sort: i, createdById: user.id } });
      }
    }
    // Retired tags keep their own key unless a listed tag took it (then they stay under the placeholder key).
    const taken = new Set(rows.map((r) => tagKey(r.label)));
    for (const [i, t] of retired.entries()) {
      if (!taken.has(t.key)) await tx.tag.update({ where: { id: t.id }, data: { key: t.key, sort: rows.length + i } });
    }
  });
  await audit("MASTER_TAGS_SAVED", { userId: user.id, entity: "Tag", detail: { added, renames, removed: gone.filter((g) => !used(g)).map((g) => g.label), retired: retired.map((t) => t.label) } });
  revalidatePath("/masters");
  const notes = [
    renames.length ? `Renamed on every task and document that has ${renames.length === 1 ? "it" : "them"}.` : "",
    retired.length ? `Still on records, so kept as inactive: ${retired.map((t) => t.label).join(", ")}.` : "",
  ].filter(Boolean);
  return { ok: true, errors: [], note: notes.join(" ") || undefined };
}
