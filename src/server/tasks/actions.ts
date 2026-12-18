"use server";
// Task updates from the task page. Permission: PLAN area; O-level roles (Engineer, Contractor, Customer Resource)
// may update only tasks they own or co-own. Dates arrive as ISO from <DateInput>.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { formatDate } from "@/lib/dates";
import { canEditItem, roleIn } from "@/lib/permissions";
import { cascadeAutoComplete } from "./deps";
import { isOnTask } from "@/lib/assignees";

const isoOrEmpty = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).transform((s) => (s ? new Date(s + "T00:00:00Z") : null));

const Input = z.object({
  id: z.string().min(1),
  status: z.enum(["NOT_STARTED", "IN_PROGRESS", "ON_HOLD", "COMPLETE"]),
  pct: z.coerce.number().min(0).max(100),
  plannedStart: isoOrEmpty, plannedEnd: isoOrEmpty, actualStart: isoOrEmpty, actualEnd: isoOrEmpty,
  /** Mobile pages send their own path so the user stays in the mobile view. */
  ret: z.string().regex(/^\/m(\/[\w./?=&%-]*)?$/).optional(),
});

export async function updateTask(form: FormData) {
  const user = await requireUser();
  const v = Input.parse(Object.fromEntries(form));
  const t = await db.task.findUnique({ where: { id: v.id }, include: { module: { include: { stream: true } }, assignees: { select: { userId: true } } } });
  if (!t || t.kind === "SECTION") throw new Error("Task not found");
  const role = roleIn(user, t.module.stream.programId);
  const owns = isOnTask(t, user.id);
  if (!role || !canEditItem(role, "PLAN", owns)) throw new Error("Not allowed");
  // Input mistakes go back to the form as a message; permission failures above throw.
  const home = v.ret ?? `/tasks/${encodeURIComponent(t.id)}`;
  const join = home.includes("?") ? "&" : "?";
  const back = (e: string): never => redirect(`${home}${join}e=${encodeURIComponent(e)}`);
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
  // Completing a task completes the tasks that wait on it with auto-complete (and their chains).
  const auto = await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: t.id }, data });
    return status === "COMPLETE" && t.status !== "COMPLETE" ? cascadeAutoComplete(tx, [t.id]) : [];
  });
  const title = (s: string) => s.toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  const pctTxt = (x: number) => `${Math.round(x * 100)}%`;
  const day = (x: Date | null) => (x ? formatDate(x) : "blank");
  const diffs = [
    t.status !== status && `status ${title(t.status)} → ${title(status)}`,
    t.pctComplete !== pct && status !== "COMPLETE" && `% ${pctTxt(t.pctComplete)} → ${pctTxt(pct)}`,
    +(t.plannedStart ?? 0) !== +(v.plannedStart ?? 0) && `planned start ${day(t.plannedStart)} → ${day(v.plannedStart)}`,
    +(t.plannedEnd ?? 0) !== +(v.plannedEnd ?? 0) && `planned end ${day(t.plannedEnd)} → ${day(v.plannedEnd)}`,
    +(t.actualStart ?? 0) !== +(v.actualStart ?? 0) && `actual start ${day(t.actualStart)} → ${day(v.actualStart)}`,
    +(t.actualEnd ?? 0) !== +(actualEnd ?? 0) && `actual end ${day(t.actualEnd)} → ${day(actualEnd)}`,
  ].filter(Boolean);
  await audit("TASK_UPDATED", {
    userId: user.id, entity: "Task", entityId: t.id, programId: t.module.stream.programId, ref: t.ref,
    summary: `changed ${t.ref ?? "a task"}${diffs.length ? ": " + diffs.join(", ") : ""}`,
    detail: { ref: t.ref, from: { status: t.status, pct: t.pctComplete }, to: { status, pct } },
  });
  for (const a of auto) await audit("TASK_AUTO_COMPLETED", { userId: user.id, entity: "Task", entityId: a.taskId, programId: t.module.stream.programId, ref: a.ref, summary: a.summary });
  revalidatePath(`/tasks/${t.id}`);
  if (v.ret) revalidatePath("/m");
  redirect(`${home}${join}saved=1`);
}
