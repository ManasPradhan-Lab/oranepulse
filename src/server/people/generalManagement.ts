// General Management lookup shared by the allocation paths (setAllocation, imports, fill from bench). Rules: src/lib/people.ts.
import { db } from "@/lib/db";

export async function isGeneralManagement(resourceId: string): Promise<boolean> {
  const r = await db.resource.findUnique({ where: { id: resourceId }, select: { generalManagement: true } });
  return r?.generalManagement ?? false;
}
