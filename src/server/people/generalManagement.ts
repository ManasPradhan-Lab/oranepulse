// General Management: shared by the Allocation tab action, the allocation paths and the Resources imports. Rules: src/lib/people.ts.
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canSetGeneralManagement, GM_LABEL, GM_LEVEL, gmLevelOf, type GmLevel } from "@/lib/people";

/** The person's General Management level, or null when they are not General Management. */
export async function gmLevelOfId(resourceId: string): Promise<GmLevel | null> {
  const r = await db.resource.findUnique({ where: { id: resourceId }, select: { generalManagement: true, gmLevel: true } });
  return r ? gmLevelOf(r) : null;
}

/**
 * Moves a person to a General Management level (or OFF). Organization level takes no allocation: with allocations it is
 * refused unless `removeAllocations` (the Allocation tab's tick box); imports never remove them. Project level keeps the
 * allocations and clears their modules. Returns the reason when refused, else null. Logged (staff history, Project Log, audit).
 */
export async function changeGmLevel(resourceId: string, want: GmLevel | "OFF", by: { id: string; orgRole: string }, o: { removeAllocations?: boolean; source?: string } = {}): Promise<string | null> {
  const r = await db.resource.findUnique({ where: { id: resourceId }, include: { allocations: { include: { program: true } } } });
  if (!r) return "Resource not found.";
  const cur = gmLevelOf(r) ?? "OFF";
  if (cur === want) return null;
  if (!canSetGeneralManagement(by.orgRole)) return `${GM_LABEL} not changed: only Admin, Portfolio Manager or Head of HR set it.`;
  const allocs = r.allocations.filter((a) => a.pct > 0 || want === "ORG");
  if (want === "ORG" && allocs.length && !o.removeAllocations)
    return `${GM_LEVEL.ORG.label} not set: still allocated to ${allocs.map((a) => a.program.code).join(", ")}. Remove those (tick the box on their Allocation tab), or choose ${GM_LEVEL.PROJECT.label}.`;
  const how = o.source ? ` (${o.source})` : "";
  const moduled = r.allocations.filter((a) => a.moduleId);
  await db.$transaction(async (tx) => {
    if (want === "ORG") await tx.allocation.deleteMany({ where: { resourceId } });
    if (want === "PROJECT" && moduled.length) await tx.allocation.updateMany({ where: { resourceId }, data: { moduleId: null } });
    await tx.resource.update({
      where: { id: resourceId },
      data: want === "OFF" ? { generalManagement: false } : { generalManagement: true, gmLevel: want, ...(r.status === "BENCH" ? { status: "ACTIVE", benchFrom: null } : {}) },
    });
    const removed = want === "ORG" && r.allocations.length ? `; removed ${r.allocations.map((a) => `${a.program.code} ${a.pct}%`).join(", ")}` : "";
    await tx.staffLog.create({ data: { resourceId, byId: by.id, what: want === "OFF" ? `${GM_LABEL} switched off${how}` : `${GM_LABEL}: ${GM_LEVEL[want].label}${how}${removed}${want === "PROJECT" && moduled.length ? "; modules cleared" : ""}` } });
  });
  if (want === "ORG") for (const a of r.allocations) await audit("ALLOCATION_REMOVED", { userId: by.id, entity: "Resource", entityId: r.id, programId: a.programId, summary: `removed ${r.name}'s ${a.pct}% allocation to ${a.program.code} (moved to ${GM_LEVEL.ORG.label})`, detail: { pct: a.pct, projectRole: a.projectRole } });
  if (want === "PROJECT") for (const a of r.allocations) await audit("ALLOCATION_SET", { userId: by.id, entity: "Resource", entityId: r.id, programId: a.programId, summary: `${r.name} is ${GM_LEVEL.PROJECT.label} on ${a.program.code} (${a.pct}%, no module)`, detail: { pct: a.pct, moduleId: null } });
  await audit(want === "OFF" ? "GENERAL_MANAGEMENT_OFF" : "GENERAL_MANAGEMENT_ON", { userId: by.id, entity: "Resource", entityId: r.id, summary: want === "OFF" ? `switched off ${GM_LABEL} for ${r.name}${how}` : `marked ${r.name} as ${GM_LABEL}, ${GM_LEVEL[want].label}${how}`, detail: { from: cur, to: want } });
  return null;
}
