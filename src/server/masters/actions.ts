"use server";
// Masters: saving a dropdown list, Portfolios and Customers from the Masters grid. Each save is one transaction and one audit row.
// A value still used by records is never deleted: removing it retires it (inactive), so old records keep their value.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditLists, canEditOrgMasters, cleanLabel, listProblems, masterList, newMasterId } from "@/lib/masters";
import { delegate, usage } from "./options";

export type MasterSaveResult = { ok: boolean; errors: { row: number; message: string }[]; note?: string };

const Row = z.object({ id: z.string().max(60), label: z.string().max(300), active: z.boolean(), orig: z.string().max(300).optional() });

export async function saveList(key: string, input: unknown[]): Promise<MasterSaveResult> {
  const user = await requireUser();
  if (!canEditLists(user.orgRole)) return { ok: false, errors: [{ row: -1, message: "Only Admin can change dropdown lists." }] };
  const list = masterList(key);
  if (!list) return { ok: false, errors: [{ row: -1, message: "Unknown list." }] };
  const rows = z.array(Row).max(1000).parse(input);
  const errors = listProblems(list, rows);
  if (errors.length) return { ok: false, errors };

  const clean = rows.map((r) => ({ ...r, label: cleanLabel(list, r.label) }));
  const renames = clean.filter((r) => r.orig && r.orig !== r.label).map((r) => ({ from: r.orig!, to: r.label }));
  const used = await usage(list);
  const before = await db.masterValue.findMany({ where: { list: key } });
  const keptLabels = new Set([...clean.map((r) => r.label), ...renames.map((r) => r.from)]);
  // Removed values that records still use stay on as retired, so they show on those records and can be brought back.
  const retired = [...new Set([...before.map((b) => b.label), ...used.keys()])].filter((l) => !keptLabels.has(l) && (used.get(l) ?? 0) > 0);

  let moved = 0;
  await db.$transaction(async (tx) => {
    await tx.masterValue.deleteMany({ where: { list: key } });
    await tx.masterValue.createMany({
      data: [
        ...clean.map((r, i) => ({ list: key, label: r.label, active: r.active, sort: i, updatedBy: user.id })),
        ...retired.map((l, i) => ({ list: key, label: l, active: false, sort: clean.length + i, updatedBy: user.id })),
      ],
    });
  });
  for (const r of renames) for (const u of list.usedIn) moved += (await delegate(u.model).updateMany({ where: { ...(u.where ?? {}), [u.field]: r.from }, data: { [u.field]: r.to } })).count;

  const added = clean.filter((r) => !r.orig).map((r) => r.label);
  const removed = before.map((b) => b.label).filter((l) => !keptLabels.has(l) && !retired.includes(l));
  await audit("MASTER_LIST_SAVED", { userId: user.id, entity: "MasterValue", entityId: key, detail: { list: list.label, added, renames, removed, retired } });
  revalidatePath("/masters");
  const notes = [
    moved ? `${moved} record${moved === 1 ? "" : "s"} updated with the new name${renames.length === 1 ? "" : "s"}.` : "",
    retired.length ? `Still in use, so kept as inactive: ${retired.join(", ")}.` : "",
  ].filter(Boolean);
  return { ok: true, errors: [], note: notes.join(" ") || undefined };
}

const OrgRow = z.object({ id: z.string().max(60), name: z.string().max(200), extra: z.string().max(120), active: z.boolean() });

/** Portfolios (name, industry) or Customers (name, short name). A row with programs is retired instead of deleted. */
export async function saveOrgMaster(kind: "portfolio" | "customer", input: unknown[]): Promise<MasterSaveResult> {
  const user = await requireUser();
  if (!canEditOrgMasters(user.orgRole)) return { ok: false, errors: [{ row: -1, message: "Only Admin or a Portfolio Manager can change this list." }] };
  const rows = z.array(OrgRow).max(500).parse(input).map((r) => ({ ...r, name: r.name.replace(/\s+/g, " ").trim(), extra: r.extra.replace(/\s+/g, " ").trim() }));
  const errors: MasterSaveResult["errors"] = [];
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    if (!r.name) errors.push({ row: i, message: "Name is empty." });
    const k = r.name.toLowerCase();
    if (r.name && seen.has(k)) errors.push({ row: i, message: `Same as row ${seen.get(k)! + 1}.` });
    else seen.set(k, i);
  });
  if (errors.length) return { ok: false, errors };

  const existing = kind === "portfolio"
    ? await db.portfolio.findMany({ include: { _count: { select: { programs: true } } } })
    : await db.customer.findMany({ include: { _count: { select: { programs: true, users: true } } } });
  const byId = new Map(existing.map((e) => [e.id, e]));
  const taken = new Set(existing.map((e) => e.id));
  const keep = new Set(rows.map((r) => r.id));
  const gone = existing.filter((e) => !keep.has(e.id));
  const inUse = (e: (typeof existing)[number]) => e._count.programs + ("users" in e._count ? (e._count as { users: number }).users : 0) > 0;
  const retired = gone.filter(inUse).map((e) => e.name);
  let added = 0;

  await db.$transaction(async (tx) => {
    for (const [i, r] of rows.entries()) {
      const old = byId.get(r.id);
      if (kind === "portfolio") {
        const data = { name: r.name, industry: r.extra || null, active: r.active, sort: i };
        if (old) await tx.portfolio.update({ where: { id: r.id }, data });
        else { const id = newMasterId("PF", r.name, taken); taken.add(id); added++; await tx.portfolio.create({ data: { id, ...data } }); }
      } else {
        const data = { name: r.name, short: r.extra || null, active: r.active };
        if (old) await tx.customer.update({ where: { id: r.id }, data });
        else { const id = newMasterId("CU", r.name, taken); taken.add(id); added++; await tx.customer.create({ data: { id, ...data } }); }
      }
    }
    for (const e of gone) {
      if (kind === "portfolio") {
        if (inUse(e)) await tx.portfolio.update({ where: { id: e.id }, data: { active: false } }); else await tx.portfolio.delete({ where: { id: e.id } });
      } else if (inUse(e)) await tx.customer.update({ where: { id: e.id }, data: { active: false } }); else await tx.customer.delete({ where: { id: e.id } });
    }
  });
  await audit(kind === "portfolio" ? "MASTER_PORTFOLIOS_SAVED" : "MASTER_CUSTOMERS_SAVED", {
    userId: user.id, entity: kind === "portfolio" ? "Portfolio" : "Customer",
    detail: { added, removed: gone.filter((e) => !inUse(e)).map((e) => e.name), retired },
  });
  revalidatePath("/masters");
  return { ok: true, errors: [], note: retired.length ? `Still linked to programs or users, so kept as inactive: ${retired.join(", ")}.` : undefined };
}
