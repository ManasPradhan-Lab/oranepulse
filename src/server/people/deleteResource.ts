"use server";
// Delete a resource completely (Manas 19 Dec): Admin only. With no active allocation it goes after a plain confirm;
// with active allocations Admin confirms their removal first (typed name). Open work goes to the replacement first
// (handover, PR #62). Every resource is a user (PR #51), so a linked login is deleted too, the same way as
// Admin › Users › Delete: records stay with the name blank, completed tasks keep the name, the audit is kept.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEdit } from "@/lib/permissions";
import { activeAllocations, resourceDeleteBlock } from "@/lib/resourceDelete";
import { handoverBeforeLeaving } from "@/server/handover/core";
import { deleteUserEverywhere } from "@/server/admin/deleteUser";

async function requireAdmin() {
  const user = await requireUser();
  if (!canEdit(user.orgRole, "ADMIN")) throw new Error("Only Admin can delete a resource.");
  return user;
}

const loadResource = (id: string) => db.resource.findUnique({
  where: { id },
  include: { user: { select: { id: true, email: true, orgRole: true, active: true } }, allocations: { include: { program: { select: { id: true, code: true, name: true, closedAt: true } } }, orderBy: { pct: "desc" } } },
});

export type ResourceDeleteImpact = {
  id: string; name: string; login: string | null;
  active: { programId: string; code: string; name: string; pct: number }[];
  otherAllocations: number; timesheets: number; attendanceDays: number; leaveRequests: number;
};

/** What deleting would remove, for the confirmation. */
export async function resourceDeleteImpact(id: string): Promise<ResourceDeleteImpact | null> {
  await requireAdmin();
  const r = await loadResource(z.string().parse(id));
  if (!r) return null;
  const active = activeAllocations(r.allocations);
  const [timesheets, attendanceDays, leaveRequests] = await Promise.all([
    db.timesheet.count({ where: { resourceId: r.id } }), db.attendance.count({ where: { resourceId: r.id } }), db.leaveRequest.count({ where: { resourceId: r.id } }),
  ]);
  return {
    id: r.id, name: r.name, login: r.user?.email ?? null,
    active: active.map((a) => ({ programId: a.program.id, code: a.program.code, name: a.program.name, pct: a.pct })),
    otherAllocations: r.allocations.length - active.length, timesheets, attendanceDays, leaveRequests,
  };
}

const In = z.object({ id: z.string(), removeActiveAllocations: z.boolean().default(false), confirmName: z.string().default(""), replacementResourceId: z.string().nullish() });
export type DeleteResourceResult = { ok: boolean; message: string; needAllocationConfirm?: boolean; needReplacement?: boolean };

export async function deleteResource(input: z.input<typeof In>): Promise<DeleteResourceResult> {
  const admin = await requireAdmin();
  const x = In.parse(input);
  const r = await loadResource(x.id);
  if (!r) return { ok: false, message: "This resource no longer exists." };
  const active = activeAllocations(r.allocations);
  const lastAdmin = !!r.user && r.user.orgRole === "ADMIN" && (await db.user.count({ where: { orgRole: "ADMIN", active: true, id: { not: r.user.id } } })) === 0;
  const block = resourceDeleteBlock({ actorIsAdmin: true, selfDelete: r.userId === admin.id, lastAdmin, activeCount: active.length, confirmedAllocations: x.removeActiveAllocations });
  if (block) return { ok: false, ...block };
  if (active.length && x.confirmName.trim().toLowerCase() !== r.name.trim().toLowerCase()) return { ok: false, message: "Type the resource's name exactly to confirm.", needAllocationConfirm: true };

  // Open work goes to the replacement first (required while they hold any).
  const h = await handoverBeforeLeaving(admin, { resourceId: r.id, userId: r.userId, name: r.name }, x.replacementResourceId, "resource deleted");
  if (h.error) return { ok: false, message: h.error, needReplacement: true };

  let login: Awaited<ReturnType<typeof deleteUserEverywhere>> | null = null;
  if (r.user) login = await deleteUserEverywhere(r.user.id, admin.id);
  const removed = await db.$transaction(async (tx) => {
    await tx.attendanceChange.deleteMany({ where: { resourceId: r.id } });
    // Cascades: allocations, attendance, leave, timesheets, staffing history. Leave cover and resource requests keep their record with the name blank.
    await tx.resource.delete({ where: { id: r.id } });
    return r.allocations.length;
  }, { timeout: 30_000 });

  // Each removed active allocation is logged in its program's Project Log.
  for (const a of active) await audit("ALLOCATION_REMOVED", { userId: admin.id, entity: "Resource", entityId: r.id, programId: a.program.id, summary: `removed ${r.name}'s ${a.pct}% allocation to ${a.program.code} (resource deleted)`, detail: { pct: a.pct, projectRole: a.projectRole } });
  await audit("RESOURCE_DELETED", {
    userId: admin.id, entity: "Resource", entityId: r.id, summary: `deleted resource ${r.name}${r.user ? ` and login ${r.user.email}` : ""}`,
    detail: { name: r.name, email: r.email, employeeId: r.employeeId, login: r.user?.email ?? null, allocations: r.allocations.map((a) => ({ program: a.program.code, pct: a.pct, active: active.includes(a) })), allocationsRemoved: removed, ...(login ?? {}) },
  });
  if (r.user) await audit("USER_DELETED", { userId: admin.id, entity: "User", entityId: r.user.id, summary: `deleted user ${r.name} (${r.user.email}) with their resource record`, detail: { name: r.name, email: r.user.email, role: r.user.orgRole, ...(login ?? {}) } });
  revalidatePath("/resources");
  revalidatePath("/admin");
  const parts = [`${r.name} was deleted.`, active.length ? `${active.length} active allocation${active.length === 1 ? " was" : "s were"} removed.` : "", r.user ? "Their login was deleted too." : "", h.note.trim()];
  return { ok: true, message: parts.filter(Boolean).join(" ") };
}
