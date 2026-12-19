"use server";
// Admin › Users › Add Users grid: saves typed or pasted rows (auto-save). New rows create users; a row that already has
// its Pulse ID updates that user. Every change is audited. Only Admin (ADMIN area "E").
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEdit, isCustomer } from "@/lib/permissions";
import { checkUserRow, isBlank, type UserRow } from "@/lib/userRows";
import { syncFromUser } from "@/lib/personSync";

const Row = z.object({ id: z.string().optional(), name: z.string().max(200).optional(), email: z.string().max(300).optional(), role: z.string().max(80).optional(), title: z.string().max(200).optional(), org: z.string().max(200).optional(), program: z.string().max(40).optional(), programRole: z.string().max(80).optional() });
export type RowResult = { i: number; id?: string; error?: string; created?: boolean };

export async function saveUserRows(rows: { i: number; row: UserRow }[]): Promise<RowResult[]> {
  const admin = await requireUser();
  if (!canEdit(admin.orgRole, "ADMIN")) throw new Error("Only Admin can add users.");
  const list = z.array(z.object({ i: z.number().int(), row: Row })).max(500).parse(rows);
  const [customers, programs] = await Promise.all([
    db.customer.findMany({ select: { id: true, name: true } }),
    db.program.findMany({ select: { id: true, code: true, customerId: true } }),
  ]);
  const out: RowResult[] = [];
  for (const { i, row } of list) {
    if (isBlank(row)) continue;
    const c = checkUserRow(row, customers, programs);
    if (!c.ok) { out.push({ i, id: row.id, error: c.error }); continue; }
    const d = c.row;
    const clash = await db.user.findUnique({ where: { email: d.email } });
    if (clash && clash.id !== row.id) { out.push({ i, id: row.id, error: `${d.email} already belongs to ${clash.name}.` }); continue; }
    if (row.id) {
      const u = await db.user.findUnique({ where: { id: row.id } });
      if (!u) { out.push({ i, error: "This user no longer exists." }); continue; }
      if (isCustomer(u.orgRole) !== isCustomer(d.role)) { out.push({ i, id: u.id, error: "An account cannot move between customer and Orane roles." }); continue; }
      if (u.id === admin.id && d.role !== "ADMIN") { out.push({ i, id: u.id, error: "You cannot remove your own Admin access." }); continue; }
      const from = { name: u.name, email: u.email, role: u.orgRole, title: u.title, customerId: u.customerId };
      const to = { name: d.name, email: d.email, role: d.role, title: d.title, customerId: d.customerId };
      const changed = (Object.keys(to) as (keyof typeof to)[]).filter((k) => from[k] !== to[k]);
      if (changed.length) {
        await db.user.update({ where: { id: u.id }, data: { name: d.name, email: d.email, orgRole: d.role, title: d.title, customerId: d.customerId } });
        await audit("USER_UPDATED", { userId: admin.id, entity: "User", entityId: u.id, detail: { via: "Add Users grid", from: Object.fromEntries(changed.map((k) => [k, from[k]])), to: Object.fromEntries(changed.map((k) => [k, to[k]])) } });
      }
      await syncFromUser(db, u.id);
      if (d.program) await setProgram(admin.id, u.id, d.program);
      out.push({ i, id: u.id });
    } else {
      const u = await db.user.create({ data: { active: true, name: d.name, email: d.email, orgRole: d.role, title: d.title, customerId: d.customerId } });
      await audit("USER_CREATED", { userId: admin.id, entity: "User", entityId: u.id, detail: { via: "Add Users grid", email: d.email, role: d.role, customerId: d.customerId } });
      await syncFromUser(db, u.id);
      if (d.program) await setProgram(admin.id, u.id, d.program);
      out.push({ i, id: u.id, created: true });
    }
  }
  if (out.some((r) => r.id && !r.error)) revalidatePath("/admin");
  return out;
}

async function setProgram(adminId: string, userId: string, p: { id: string; role: import("@prisma/client").Role }) {
  const m = await db.membership.findUnique({ where: { userId_programId: { userId, programId: p.id } } });
  if (m?.role === p.role) return;
  await db.membership.upsert({ where: { userId_programId: { userId, programId: p.id } }, update: { role: p.role }, create: { userId, programId: p.id, role: p.role } });
  await audit("MEMBERSHIP_SET", { userId: adminId, entity: "User", entityId: userId, detail: { programId: p.id, role: p.role, via: "Add Users grid" } });
}
