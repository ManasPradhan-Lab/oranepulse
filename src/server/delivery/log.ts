import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";

type Tx = Prisma.TransactionClient | PrismaClient;
export type Entity = "GAP" | "FRD" | "DEPENDENCY" | "RISK" | "OPEN_ITEM" | "DELIVERABLE" | "DOCUMENT";

/** Adds a line to a record's update log (RecordNote). */
export function logNote(o: { programId: string; entity: Entity; entityId: string; userId: string | null; text: string; kind?: string }, tx: Tx = db) {
  return tx.recordNote.create({ data: { programId: o.programId, entity: o.entity, entityId: o.entityId, userId: o.userId, text: o.text.slice(0, 2000), kind: o.kind ?? "NOTE" } });
}

export function notesOf(entity: Entity, entityId: string) {
  return db.recordNote.findMany({ where: { entity, entityId }, orderBy: { at: "desc" }, include: { user: { select: { name: true } } }, take: 200 });
}

/** Program a record belongs to (for permission checks), or null. */
export async function programOf(entity: Entity, id: string): Promise<string | null> {
  switch (entity) {
    case "GAP": return (await db.gap.findUnique({ where: { id }, select: { frd: { select: { module: { select: { stream: { select: { programId: true } } } } } } } }))?.frd.module.stream.programId ?? null;
    case "FRD": return (await db.frd.findUnique({ where: { id }, select: { module: { select: { stream: { select: { programId: true } } } } } }))?.module.stream.programId ?? null;
    case "DEPENDENCY": return (await db.dependency.findUnique({ where: { id }, select: { programId: true } }))?.programId ?? null;
    case "RISK": return (await db.risk.findUnique({ where: { id }, select: { programId: true } }))?.programId ?? null;
    case "OPEN_ITEM": return (await db.openItem.findUnique({ where: { id }, select: { programId: true } }))?.programId ?? null;
    case "DELIVERABLE": {
      const d = await db.deliverable.findUnique({ where: { id }, select: { programId: true, stream: { select: { programId: true } } } });
      return d?.programId ?? d?.stream?.programId ?? null;
    }
    case "DOCUMENT": return (await db.document.findUnique({ where: { id }, select: { programId: true } }))?.programId ?? null;
  }
}
