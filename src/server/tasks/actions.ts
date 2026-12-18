"use server";
// Task updates from the task page. Permission: PLAN area; O-level roles (Engineer, Contractor, Customer Resource)
// may update only tasks they own or co-own. Dates arrive as ISO from <DateInput>.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditItem, roleIn } from "@/lib/permissions";

const isoOrEmpty = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).transform((s) => (s ? new Date(s + "T00:00:00Z") : null));

const Input = z.object({
  id: z.string().min(1),
  status: z.enum(["NOT_STARTED", "IN_PROGRESS", "ON_HOLD", "COMPLETE"]),
  pct: z.coerce.number().min(0).max(100),
  plannedStart: isoOrEmpty, plannedEnd: isoOrEmpty, actualStart: isoOrEmpty, actualEnd: isoOrEmpty,
});

export async function updateTask(form: FormData) {
  const user = await requireUser();
  const v = Input.parse(Object.fromEntries(form));
  const t = await db.task.findUnique({ where: { id: v.id }, include: { module: { include: { stream: true } } } });
  if (!t || t.kind === "SECTION") throw new Error("Task not found");
  const role = roleIn(user, t.module.stream.programId);
  const owns = t.ownerId === user.id || t.coOwnerId === user.id;
  if (!role || !canEditItem(role, "PLAN", owns)) throw new Error("Not allowed");
  // Input mistakes go back to the form as a message; permission failures above throw.
  const back = (e: string): never => redirect(`/tasks/${encodeURIComponent(t.id)}?e=${encodeURIComponent(e)}`);
  if (v.plannedStart && v.plannedEnd && v.plannedEnd < v.plannedStart) back("Planned End is before Planned Start.");
  if (v.actualStart && v.actualEnd && v.actualEnd < v.actualStart) back("Actual End is before Actual Start.");

  // Keep status and % consistent: 100% means Complete and the other way round.
  let pct = v.pct / 100;
  let status = v.status;
  if (status === "COMPLETE") pct = 1;
  else if (pct >= 1) status = "COMPLETE";
  else if (pct > 0 && status === "NOT_STARTED") status = "IN_PROGRESS";
  const actualEnd = status === "COMPLETE" ? v.actualEnd ?? new Date(new Date().toISOString().slice(0, 10)) : v.actualEnd;

  const data = { status, pctComplete: pct, plannedStart: v.plannedStart, plannedEnd: v.plannedEnd, actualStart: v.actualStart, actualEnd };
  await db.task.update({ where: { id: t.id }, data });
  await audit("TASK_UPDATED", {
    userId: user.id, entity: "Task", entityId: t.id,
    detail: { ref: t.ref, from: { status: t.status, pct: t.pctComplete }, to: { status, pct } },
  });
  revalidatePath(`/tasks/${t.id}`);
  redirect(`/tasks/${encodeURIComponent(t.id)}?saved=1`);
}
