// General Management helpers shared by the allocation paths and the Resources imports. Rules: src/lib/people.ts.
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canSetGeneralManagement, GM_LABEL } from "@/lib/people";
export { parseYesNo } from "@/lib/people";

export async function isGeneralManagement(resourceId: string): Promise<boolean> {
  const r = await db.resource.findUnique({ where: { id: resourceId }, select: { generalManagement: true } });
  return r?.generalManagement ?? false;
}

/**
 * Sets General Management from an import row. Refuses (returns the reason) when the importer may not set it, or when the
 * person still has program allocations: removing those stays a deliberate step on their Allocation tab.
 */
export async function setGeneralManagementFromImport(resourceId: string, want: boolean | undefined, by: { id: string; orgRole: string }): Promise<string | null> {
  if (want === undefined) return null;
  const r = await db.resource.findUnique({ where: { id: resourceId }, include: { allocations: { include: { program: true } } } });
  if (!r || r.generalManagement === want) return null;
  if (!canSetGeneralManagement(by.orgRole)) return `${GM_LABEL} not changed: only Admin, Portfolio Manager or Head of HR set it.`;
  if (want && r.allocations.length) return `${GM_LABEL} not set: still allocated to ${r.allocations.map((a) => a.program.code).join(", ")}. Remove those on their Allocation tab first.`;
  await db.resource.update({ where: { id: resourceId }, data: want ? { generalManagement: true, status: r.status === "BENCH" ? "ACTIVE" : r.status, benchFrom: null } : { generalManagement: false } });
  await db.staffLog.create({ data: { resourceId, byId: by.id, what: want ? `Marked ${GM_LABEL} by import (company overhead, all programs, no timesheet)` : `${GM_LABEL} switched off by import` } });
  await audit(want ? "GENERAL_MANAGEMENT_ON" : "GENERAL_MANAGEMENT_OFF", { userId: by.id, entity: "Resource", entityId: resourceId, summary: `${want ? "marked" : "unmarked"} ${r.name} as ${GM_LABEL} (Resources import)` });
  return null;
}
