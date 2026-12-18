import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";

/** Records who did what. Never throws: an audit failure must not break the action itself, but it is logged. */
export async function audit(action: string, o: { userId?: string | null; entity?: string; entityId?: string; detail?: Prisma.InputJsonValue } = {}) {
  try {
    await db.auditLog.create({ data: { action, userId: o.userId ?? null, entity: o.entity, entityId: o.entityId, detail: o.detail } });
  } catch (e) {
    console.error("[audit] failed", action, e);
  }
}
