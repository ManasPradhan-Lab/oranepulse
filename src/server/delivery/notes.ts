"use server";
// "Add Update" on any delivery record.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { back, programAction } from "./context";
import { logNote, programOf, type Entity } from "./log";
import { recordHref } from "./links";

const Input = z.object({ entity: z.enum(["GAP", "DEPENDENCY", "RISK", "OPEN_ITEM", "DELIVERABLE"]), entityId: z.string().min(1), text: z.string().trim().min(1).max(2000) });

export async function addNote(form: FormData) {
  const v = Input.parse(Object.fromEntries(form));
  const programId = await programOf(v.entity as Entity, v.entityId);
  if (!programId) throw new Error("Record not found");
  const { program, may, user } = await programAction(programId);
  let ok: boolean;
  switch (v.entity) {
    case "GAP": ok = may.req.edit || may.req.approve; break;
    case "DEPENDENCY": {
      const d = await db.dependency.findUniqueOrThrow({ where: { id: v.entityId } });
      // Customers who can see a dependency may answer on it (that is the point of the log); own-only roles on their own.
      ok = may.dep.edit || (may.dep.ownOnly && d.ownerId === user.id) || (may.customer && may.dep.view && d.ownerSide === "CUSTOMER");
      break;
    }
    case "RISK": ok = may.risk.edit; break;
    case "OPEN_ITEM": ok = may.decision.edit; break;
    default: ok = may.deliverable.edit || may.deliverable.approve;
  }
  if (!ok) throw new Error("Not allowed");
  await logNote({ programId, entity: v.entity as Entity, entityId: v.entityId, userId: user.id, text: v.text });
  const href = recordHref(program.code, v.entity, v.entityId)!;
  revalidatePath(href.split("?")[0]);
  back(href, { ok: "Update added." });
}
