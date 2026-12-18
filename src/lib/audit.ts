import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { humanize, kindOf, resolveProgram } from "./projectLog";

type AuditOpts = {
  userId?: string | null; entity?: string; entityId?: string; detail?: Prisma.InputJsonValue;
  /** Project Log: the program, record reference and a plain-text line ("changed status of 2001-TSK-0042 to Done").
   *  All optional: programId and ref are looked up from entity/entityId, the line is made from the action. */
  programId?: string | null; ref?: string | null; summary?: string;
};

/** Records who did what (security audit + Project Log). Never throws: an audit failure must not break the action itself. */
export async function audit(action: string, o: AuditOpts = {}) {
  try {
    const kind = kindOf(action);
    let programId = o.programId ?? null;
    let ref = o.ref ?? null;
    if (kind && (!programId || !ref)) {
      const r = await resolveProgram(o.entity, o.entityId);
      programId ??= r?.programId ?? null;
      ref ??= r?.ref ?? null;
    }
    const summary = o.summary ?? (kind && programId ? `${humanize(action)}${ref ? ` ${ref}` : ""}` : null);
    await db.auditLog.create({
      data: { action, userId: o.userId ?? null, entity: o.entity, entityId: o.entityId, detail: o.detail, programId, kind: programId ? kind : null, ref, summary },
    });
  } catch (e) {
    console.error("[audit] failed", action, e);
  }
}
