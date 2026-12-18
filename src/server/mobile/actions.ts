"use server";
// Mobile quick actions: add a task in two taps and mark today's attendance. Task updates reuse updateTask (ret=/m...).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { canEditItem, roleIn } from "@/lib/permissions";
import { setAttendance } from "@/server/people/actions";

export async function quickAddTask(form: FormData) {
  const user = await requireUser();
  const moduleId = String(form.get("moduleId") ?? "");
  const title = String(form.get("title") ?? "").trim();
  const dueRaw = String(form.get("due") ?? "").trim();
  const ownerId = String(form.get("ownerId") ?? "") || user.id;
  const fail = (e: string): never => redirect(`/m/add?e=${encodeURIComponent(e)}&title=${encodeURIComponent(title)}&moduleId=${encodeURIComponent(moduleId)}`);
  if (title.length < 2) fail("Write what needs doing.");
  const mod = await db.module.findUnique({ where: { id: moduleId }, include: { stream: true } });
  if (!mod) fail("Choose a module.");
  const programId = mod!.stream.programId;
  const role = roleIn(user, programId);
  if (!role || !canEditItem(role, "PLAN", ownerId === user.id)) fail("You can add tasks for yourself here, not for others.");
  const owner = ownerId === user.id ? user : await db.user.findFirst({ where: { id: ownerId, memberships: { some: { programId } } }, select: { id: true, name: true } });
  if (!owner) fail("That person isn't on this program.");
  const due = dueRaw ? parseDateInput(dueRaw) : null;
  if (dueRaw && !due) fail("Due date not understood. Try DDMM, e.g. 2412.");
  const task = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, programId, "TSK");
    const last = await tx.task.aggregate({ where: { moduleId }, _max: { sortOrder: true } });
    const t = await tx.task.create({ data: { id: `T-${ref}`, ref, moduleId, title, ownerId: owner!.id, ownerName: owner!.name, plannedEnd: due, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
    await tx.taskAssignee.create({ data: { taskId: t.id, userId: owner!.id } });
    return t;
  });
  await audit("TASK_CREATED", { userId: user.id, entity: "Task", entityId: task.id, programId, ref: task.ref, summary: `added ${task.ref} ${title}${owner!.id !== user.id ? ` for ${owner!.name}` : ""} (mobile)` });
  revalidatePath("/m");
  redirect(`/m?added=${encodeURIComponent(task.ref ?? "")}`);
}

export async function markToday(form: FormData) {
  const user = await requireUser();
  const res = await db.resource.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!res) redirect("/m?e=" + encodeURIComponent("You aren't in the people register yet."));
  const date = String(form.get("date") ?? "");
  try {
    await setAttendance(res!.id, date, String(form.get("code") ?? ""));
  } catch (e) {
    redirect("/m?e=" + encodeURIComponent(e instanceof Error ? e.message : "Couldn't mark attendance."));
  }
  revalidatePath("/m");
  redirect("/m");
}
