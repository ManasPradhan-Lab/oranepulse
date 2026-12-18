import "server-only";
// Creating a ticket (form, CSV import, inbound email). Not a server action: callers check access first.
import { revalidatePath } from "next/cache";
import type { TicketType } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { activeContract } from "./data";
import { TYPE_CODE } from "./tickets";
import { ticketEmail } from "./notify";

/** Creates a ticket with its reference, first message, and the created + assigned emails. Used by the form, imports and inbound mail. */
export async function createTicket(o: {
  programId: string; type: TicketType; priority: string; moduleId: string | null; subject: string; description?: string;
  gapCode?: string; cc?: string[]; channel: string; requesterName: string; requesterEmail: string; raisedById: string | null;
  authorName: string; assigneeId?: string | null; status?: string; createdAt?: Date;
}) {
  const program = await db.program.findUniqueOrThrow({ where: { id: o.programId } });
  if (o.type !== "UAT_ISSUE" && program.type !== "AMS") throw new Error("Incidents and service requests are raised on AMS programs. Use UAT Issue for project programs.");
  const mod = o.moduleId ? await db.module.findFirst({ where: { id: o.moduleId, stream: { programId: o.programId } } }) : null;
  if (o.moduleId && !mod) throw new Error("Module not found in this program.");
  let gapId: string | null = null;
  if (o.gapCode) {
    const g = await db.gap.findFirst({ where: { gapCode: o.gapCode, frd: { module: { stream: { programId: o.programId } } } } });
    if (!g) throw new Error(`Gap ${o.gapCode} not found in ${program.code}.`);
    gapId = g.id;
  }
  const contract = await activeContract(o.programId);
  const t = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, o.programId, TYPE_CODE[o.type]);
    return tx.ticket.create({
      data: {
        ref, programId: o.programId, contractId: contract?.id ?? null, type: o.type, priority: o.priority, moduleId: mod?.id ?? null, gapId,
        subject: o.subject, description: o.description || null, raisedById: o.raisedById, requesterName: o.requesterName,
        requesterEmail: o.requesterEmail, channel: o.channel, assigneeId: o.assigneeId !== undefined ? o.assigneeId : mod?.leadId ?? null,
        status: o.status ?? "NEW", ccEmails: o.cc ?? [], ...(o.createdAt ? { createdAt: o.createdAt } : {}),
        messages: { create: { authorId: o.raisedById, authorName: o.authorName, body: o.description || o.subject, ...(o.createdAt ? { at: o.createdAt } : {}) } },
      },
    });
  });
  await audit("TICKET_RAISED", { userId: o.raisedById, entity: "Ticket", entityId: t.id, detail: { ref: t.ref, priority: t.priority } });
  await ticketEmail(t.id, "created");
  if (t.assigneeId) await ticketEmail(t.id, "assigned");
  revalidatePath("/tickets");
  return t.ref;
}

