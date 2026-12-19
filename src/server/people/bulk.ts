"use server";
// Resources › bulk update: preview and apply. Rules in src/lib/bulk.ts; every change logged per person plus one summary row.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditResource, canSeeAttendance, canStaff } from "@/lib/people";
import { planBulk, type BulkPlan, type BulkSet } from "@/lib/bulk";
import { getOptionsMap } from "@/server/masters/options";
import { asPerson, loadViewer } from "./context";

const Opt = z.string().trim().max(120).nullable().optional();
const SetZ = z.object({
  designation: Opt, resourceType: Opt, contractorCompany: Opt, location: Opt, managerId: Opt, status: z.string().optional(),
  attendanceApplicable: z.boolean().optional(),
  alloc: z.object({ programId: z.string().min(1), moduleId: z.string().nullable().optional(), pct: z.number().min(0).max(100).optional(), projectRole: Opt }).optional(),
});

async function plan(ids: string[], raw: BulkSet) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const set = SetZ.parse(raw) as BulkSet;
  if (!ids.length || ids.length > 500) throw new Error("Pick 1 to 500 people.");
  const roles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  const allocPrograms = !roles.some(canStaff) ? [] : ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole)
    ? (await db.program.findMany({ select: { id: true } })).map((p) => p.id)
    : user.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR").map((m) => m.programId);
  const rights = {
    manager: ["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole),
    status: roles.some(canStaff), allocPrograms,
  };
  // values must come from Masters (or be blank)
  const o = await getOptionsMap(["designation", "resourceType", "location", "contractorCompany", "projectRole"]);
  const bad = (k: keyof typeof o, val: string | null | undefined) => val != null && val !== "" && !o[k].includes(val);
  if (bad("designation", set.designation) || bad("resourceType", set.resourceType) || bad("location", set.location) || bad("contractorCompany", set.contractorCompany) || bad("projectRole", set.alloc?.projectRole))
    throw new Error("Pick values from the lists (Admin › Masters).");
  for (const k of ["designation", "resourceType", "location", "contractorCompany"] as const) if (set[k] === "") set[k] = null;
  if (set.alloc?.projectRole === "") set.alloc.projectRole = null;
  if (set.managerId && !(await db.user.findFirst({ where: { id: set.managerId, active: true } }))) throw new Error("That People Manager is not an active user.");
  if (set.alloc?.moduleId && !(await db.module.findFirst({ where: { id: set.alloc.moduleId, stream: { programId: set.alloc.programId } } }))) throw new Error("That module is not in the chosen program.");

  const rows = await db.resource.findMany({ where: { id: { in: ids } }, include: { allocations: true }, orderBy: { name: "asc" } });
  const people = rows.filter((r) => canSeeAttendance(v, asPerson(r))).map((r) => ({
    id: r.id, name: r.name, designation: r.designation, resourceType: r.resourceType, contractorCompany: r.contractorCompany, location: r.location,
    managerId: r.managerId, status: r.status, attendanceApplicable: r.attendanceApplicable,
    allocations: r.allocations.map((a) => ({ programId: a.programId, pct: a.pct, moduleId: a.moduleId, projectRole: a.projectRole })),
    canEdit: canEditResource(v, asPerson(r)),
  }));
  const userIds = [set.managerId, ...people.map((p) => p.managerId)].filter(Boolean) as string[];
  const progs = set.alloc ? await db.program.findMany({ where: { id: set.alloc.programId }, select: { id: true, code: true, streams: { select: { modules: { select: { id: true, code: true } } } } } }) : [];
  const labels = {
    users: Object.fromEntries((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name])),
    programs: Object.fromEntries(progs.map((p) => [p.id, p.code])),
    modules: Object.fromEntries(progs.flatMap((p) => p.streams.flatMap((s) => s.modules.map((m) => [m.id, m.code])))),
  };
  return { user, set, plans: planBulk(people, set, rights, labels), labels };
}

export type BulkPreview = { ok: boolean; message?: string; plans: Pick<BulkPlan, "id" | "name" | "changes" | "error">[] };

export async function previewBulk(ids: string[], set: BulkSet): Promise<BulkPreview> {
  try {
    const { plans } = await plan(ids, set);
    return { ok: true, plans: plans.map(({ id, name, changes, error }) => ({ id, name, changes, error })) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not preview.", plans: [] };
  }
}

/** Applies the same plan again (rechecked against the data as it is now). Refused or unchanged people are skipped. */
export async function applyBulk(ids: string[], set: BulkSet): Promise<{ ok: boolean; message: string }> {
  try {
    const { user, plans, labels } = await plan(ids, set);
    let done = 0;
    for (const p of plans) {
      if (p.error || !p.changes.length) continue;
      await db.$transaction(async (tx) => {
        if (Object.keys(p.data).length) {
          const data: Record<string, unknown> = { ...p.data };
          if (p.data.status === "BENCH") data.benchFrom = new Date();
          await tx.resource.update({ where: { id: p.id }, data });
        }
        if (p.alloc) {
          const a = p.alloc;
          await tx.allocation.upsert({
            where: { resourceId_programId: { resourceId: p.id, programId: a.programId } },
            update: { pct: a.pct, moduleId: a.moduleId, projectRole: a.projectRole },
            create: { resourceId: p.id, programId: a.programId, pct: a.pct, moduleId: a.moduleId, projectRole: a.projectRole },
          });
          if (a.isNew) await tx.resource.update({ where: { id: p.id }, data: { status: "ACTIVE", benchFrom: null } });
        }
        await tx.staffLog.create({ data: { resourceId: p.id, byId: user.id, what: `Bulk update: ${p.changes.map((c) => `${c.field} ${c.from} → ${c.to}`).join(", ")}` } });
      });
      await audit(p.alloc ? "ALLOCATION_SET" : "RESOURCE_UPDATED", {
        userId: user.id, entity: "Resource", entityId: p.id, programId: p.alloc?.programId,
        detail: { bulk: true, changes: p.changes }, summary: `bulk-updated ${p.name}: ${p.changes.map((c) => `${c.field} → ${c.to}`).join(", ")}`,
      });
      done++;
    }
    const skipped = plans.filter((p) => p.error).length;
    await audit("RESOURCES_BULK_UPDATED", { userId: user.id, detail: { people: done, skipped, set: JSON.parse(JSON.stringify(set)), program: set.alloc ? labels.programs[set.alloc.programId] : null } });
    revalidatePath("/resources");
    return { ok: true, message: `Updated ${done} ${done === 1 ? "person" : "people"}.${skipped ? ` ${skipped} skipped (see the preview reasons).` : ""}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not apply." };
  }
}
