"use server";
// Dependencies and links from the task page and the grid's right-click menu (Manas, 18 Dec):
// "Waiting on" another task (Asana-style, optional auto-complete) and "one task in many places" (TaskLink).
// Permission: the same as editing the waiting/linked task (PLAN area; O-level roles only their own tasks).
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditItem, canView, roleIn } from "@/lib/permissions";
import { wouldCycle } from "@/lib/taskDeps-pure";
import { cascadeAutoComplete } from "./deps";
import { isOnTask } from "@/lib/assignees";

type Res = { ok: true; note?: string } | { ok: false; error: string };

async function taskFor(id: string) {
  return db.task.findUnique({
    where: { id },
    select: { id: true, ref: true, title: true, kind: true, status: true, ownerId: true, coOwnerId: true, assignees: { select: { userId: true } }, moduleId: true, milestoneId: true, module: { select: { code: true, stream: { select: { programId: true, program: { select: { code: true } } } } } } },
  });
}
type T = NonNullable<Awaited<ReturnType<typeof taskFor>>>;

async function editable(id: string): Promise<{ t: T; userId: string } | { error: string }> {
  const user = await requireUser();
  const t = await taskFor(id);
  if (!t || t.kind === "SECTION") return { error: "Task not found." };
  const role = roleIn(user, t.module.stream.programId);
  if (!role || !canEditItem(role, "PLAN", isOnTask(t, user.id))) return { error: "You can change only your own tasks." };
  return { t, userId: user.id };
}
const label = (t: { ref: string | null; title: string }) => t.ref ?? `"${t.title.slice(0, 40)}"`;
const refresh = (t: T) => { revalidatePath(`/tasks/${t.id}`); revalidatePath(`/programs/${t.module.stream.program.code}/grid`); };

/** Tasks of the same program for the pickers (ref or title contains q). */
export async function searchTasks(taskId: string, q: string) {
  const user = await requireUser();
  const t = await taskFor(taskId);
  if (!t) return [];
  const role = roleIn(user, t.module.stream.programId);
  if (!role || !canView(role, "PLAN")) return [];
  const s = q.trim().slice(0, 80);
  const rows = await db.task.findMany({
    where: {
      id: { not: taskId }, kind: "TASK", module: { stream: { programId: t.module.stream.programId } },
      ...(s ? { OR: [{ ref: { contains: s, mode: "insensitive" } }, { title: { contains: s, mode: "insensitive" } }, { ownerName: { contains: s, mode: "insensitive" } }] } : {}),
    },
    select: { id: true, ref: true, title: true, status: true, ownerName: true, owner: { select: { name: true } }, module: { select: { code: true } } },
    orderBy: [{ ref: "asc" }], take: 20,
  });
  return rows.map((r) => ({ id: r.id, ref: r.ref, title: r.title, status: r.status, owner: r.owner?.name ?? r.ownerName, module: r.module.code }));
}

const AddDep = z.object({ taskId: z.string().min(1), blockerId: z.string().min(1), autoComplete: z.boolean() });

/** taskId waits on blockerId. Either side may be the one the user is on: `side` says which (for the permission check). */
export async function addDependency(input: z.infer<typeof AddDep> & { side?: "waiting" | "blocker" }): Promise<Res> {
  const v = AddDep.safeParse(input);
  if (!v.success) return { ok: false, error: "Pick a task." };
  const { taskId, blockerId, autoComplete } = v.data;
  const e = await editable(input.side === "blocker" ? blockerId : taskId);
  if ("error" in e) return { ok: false, error: e.error };
  const [w, b] = await Promise.all([taskFor(taskId), taskFor(blockerId)]);
  if (!w || !b || w.kind === "SECTION" || b.kind === "SECTION") return { ok: false, error: "Task not found." };
  if (w.module.stream.programId !== b.module.stream.programId) return { ok: false, error: "Both tasks must be in the same program." };
  const edges = await db.taskDependency.findMany({ where: { task: { module: { stream: { programId: w.module.stream.programId } } } }, select: { taskId: true, blockerId: true } });
  if (edges.some((x) => x.taskId === taskId && x.blockerId === blockerId)) return { ok: false, error: `${label(w)} already waits on ${label(b)}.` };
  if (wouldCycle(edges, taskId, blockerId)) return { ok: false, error: `That would make a loop: ${label(b)} already waits on ${label(w)}.` };
  const d = await db.taskDependency.create({ data: { taskId, blockerId, autoComplete, createdById: e.userId } });
  await audit("TASK_DEPENDENCY_ADDED", {
    userId: e.userId, entity: "Task", entityId: taskId, programId: w.module.stream.programId, ref: w.ref,
    summary: `${label(w)} now waits on ${label(b)}${autoComplete ? " (auto-complete)" : ""}`, detail: { dependencyId: d.id, blockerId },
  });
  refresh(w); refresh(b);
  return { ok: true, note: b.status === "COMPLETE" ? `${label(b)} is already complete, so ${label(w)} is not held up by it.` : undefined };
}

export async function removeDependency(id: string): Promise<Res> {
  const d = await db.taskDependency.findUnique({ where: { id } });
  if (!d) return { ok: false, error: "Dependency already removed." };
  // Either the waiting task's or the blocker's editor may remove it.
  let e = await editable(d.taskId);
  if ("error" in e) e = await editable(d.blockerId);
  if ("error" in e) return { ok: false, error: e.error };
  const [w, b] = await Promise.all([taskFor(d.taskId), taskFor(d.blockerId)]);
  await db.taskDependency.delete({ where: { id } });
  await audit("TASK_DEPENDENCY_REMOVED", { userId: e.userId, entity: "Task", entityId: d.taskId, programId: w!.module.stream.programId, ref: w!.ref, summary: `${label(w!)} no longer waits on ${label(b!)}` });
  refresh(w!); refresh(b!);
  return { ok: true };
}

export async function setAutoComplete(id: string, autoComplete: boolean): Promise<Res> {
  const d = await db.taskDependency.findUnique({ where: { id } });
  if (!d) return { ok: false, error: "Dependency not found." };
  const e = await editable(d.taskId);
  if ("error" in e) return { ok: false, error: e.error };
  await db.taskDependency.update({ where: { id }, data: { autoComplete } });
  const b = await taskFor(d.blockerId);
  await audit("TASK_DEPENDENCY_CHANGED", { userId: e.userId, entity: "Task", entityId: d.taskId, programId: e.t.module.stream.programId, ref: e.t.ref, summary: `${label(e.t)}: auto-complete when ${label(b!)} completes ${autoComplete ? "on" : "off"}` });
  // Turning auto on when every blocker is already done completes the task now.
  let note: string | undefined;
  if (autoComplete && b?.status === "COMPLETE") {
    const logs = await db.$transaction((tx) => cascadeAutoComplete(tx, [b.id]));
    for (const l of logs) await audit("TASK_AUTO_COMPLETED", { userId: e.userId, entity: "Task", entityId: l.taskId, programId: e.t.module.stream.programId, ref: l.ref, summary: l.summary });
    if (logs.length) note = `${label(e.t)} completed: everything it waited on is done.`;
  }
  refresh(e.t);
  return { ok: true, note };
}

const Link = z.object({ taskId: z.string().min(1), placeType: z.enum(["MODULE", "MILESTONE"]), placeId: z.string().min(1) });

/** Show one task in another module or milestone too. It stays one task: completing it anywhere completes it everywhere. */
export async function linkTask(input: z.infer<typeof Link>): Promise<Res> {
  const v = Link.safeParse(input);
  if (!v.success) return { ok: false, error: "Pick a place." };
  const e = await editable(v.data.taskId);
  if ("error" in e) return { ok: false, error: e.error };
  const { t } = e;
  const pid = t.module.stream.programId;
  let name: string;
  if (v.data.placeType === "MODULE") {
    const m = await db.module.findFirst({ where: { id: v.data.placeId, stream: { programId: pid } }, select: { id: true, code: true } });
    if (!m) return { ok: false, error: "Module not found in this program." };
    if (m.id === t.moduleId) return { ok: false, error: `${label(t)} already lives in ${m.code}.` };
    name = `module ${m.code}`;
  } else {
    const m = await db.milestone.findFirst({ where: { id: v.data.placeId, programId: pid }, select: { id: true, code: true } });
    if (!m) return { ok: false, error: "Milestone not found in this program." };
    if (m.id === t.milestoneId) return { ok: false, error: `${label(t)} already belongs to ${m.code}.` };
    name = `milestone ${m.code}`;
  }
  const exists = await db.taskLink.findUnique({ where: { taskId_placeType_placeId: v.data } });
  if (exists) return { ok: false, error: `${label(t)} is already shown in ${name}.` };
  await db.taskLink.create({ data: v.data });
  await audit("TASK_LINK_ADDED", { userId: e.userId, entity: "Task", entityId: t.id, programId: pid, ref: t.ref, summary: `linked ${label(t)} into ${name}` });
  refresh(t);
  return { ok: true };
}

export async function unlinkTask(input: z.infer<typeof Link>): Promise<Res> {
  const v = Link.safeParse(input);
  if (!v.success) return { ok: false, error: "Bad link." };
  const e = await editable(v.data.taskId);
  if ("error" in e) return { ok: false, error: e.error };
  await db.taskLink.deleteMany({ where: v.data });
  await audit("TASK_LINK_REMOVED", { userId: e.userId, entity: "Task", entityId: e.t.id, programId: e.t.module.stream.programId, ref: e.t.ref, summary: `removed the link of ${label(e.t)} from a ${v.data.placeType.toLowerCase()}` });
  refresh(e.t);
  return { ok: true };
}
