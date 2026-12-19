"use server";
// Files attached to a task from the Plan Grid's task pane (Manas, 19 Dec: "quickly write a description and attach a file").
// They are ordinary vault documents linked to the task (linkedType TASK), filed under Tasks / <module> and tagged with
// the task's stream, module and milestone, so they also show in Documents.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { nextRef } from "@/lib/refs";
import { MAX_DEPTH } from "@/lib/grid";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEditItem, roleIn } from "@/lib/permissions";
import { isOnTask } from "@/lib/assignees";
import { checkUpload, ensureFolder, saveDocument } from "@/server/delivery/docstore";

const KINDS = { REFERENCE: "Reference Document", FRD: "FRD", SOLUTION: "Solution Document", EVIDENCE: "Evidence", OTHER: "Document" } as const;
type Res = { ok: true; note: string } | { ok: false; error: string };

/** Uploads one file to the task. Same rights as editing the task. */
export async function attachTaskFile(form: FormData): Promise<Res> {
  const user = await requireUser();
  const v = z.object({ taskId: z.string().min(1), kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]).default("REFERENCE") })
    .safeParse({ taskId: form.get("taskId"), kind: form.get("kind") || undefined });
  if (!v.success) return { ok: false, error: "Choose a task and a file." };
  const t = await db.task.findUnique({ where: { id: v.data.taskId }, include: { module: { include: { stream: true } }, assignees: { select: { userId: true } } } });
  if (!t || t.kind === "SECTION") return { ok: false, error: "Task not found." };
  const role = roleIn(user, t.module.stream.programId);
  if (!role || !canEditItem(role, "PLAN", isOnTask(t, user.id))) return { ok: false, error: "You can't change this task." };
  const file = form.get("file");
  const err = checkUpload(file);
  if (err) return { ok: false, error: err };
  const f = file as File;
  const programId = t.module.stream.programId;
  const r = await saveDocument({
    programId, userId: user.id, file: f, folderId: await ensureFolder(programId, "PROJECT", ["Tasks", t.module.code]),
    title: `${t.ref ? `${t.ref} · ` : ""}${f.name}`, kind: v.data.kind === "REFERENCE" ? "OTHER" : v.data.kind, linkedType: "TASK", linkedId: t.id,
    after: async (tx, docId) => { await tx.document.update({ where: { id: docId }, data: { streamId: t.module.streamId, moduleId: t.moduleId, milestoneId: t.milestoneId } }); },
  });
  const label = KINDS[v.data.kind];
  await audit("DOCUMENT_UPLOADED", { userId: user.id, entity: "Document", entityId: r.documentId, programId, ref: t.ref, summary: `attached ${label} "${f.name.slice(0, 60)}" to ${t.ref ?? t.title.slice(0, 40)}` });
  return { ok: true, note: `${label} attached.` };
}

/** Task page: adds a subtask under the task (Asana-style). It takes the task's owner, assignees, milestone and dates. */
export async function addSubtask(form: FormData) {
  const user = await requireUser();
  const v = z.object({ taskId: z.string().min(1), title: z.string().trim().max(500) }).parse({ taskId: form.get("taskId"), title: form.get("title") ?? "" });
  const t = await db.task.findUnique({
    where: { id: v.taskId },
    include: { module: { include: { stream: { include: { program: true } } } }, assignees: { select: { userId: true } }, children: { select: { sortOrder: true } } },
  });
  if (!t || t.kind === "SECTION") throw new Error("Task not found");
  const program = t.module.stream.program;
  const role = roleIn(user, program.id);
  if (!role || !canEditItem(role, "PLAN", isOnTask(t, user.id))) throw new Error("Not allowed");
  const back = (q: Record<string, string>): never => redirect(`/tasks/${encodeURIComponent(t.id)}?${new URLSearchParams(q)}`);
  if (!v.title) back({ e: "Type the subtask's name." });
  if (t.depth >= MAX_DEPTH) back({ e: "Tasks nest at most three levels. Add this one under the parent task instead." });
  const id = `${program.id}.N-${randomUUID().slice(0, 8)}`;
  const sortOrder = Math.max(0, ...t.children.map((c) => c.sortOrder)) + 10;
  const ref = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, program.id, "TSK");
    await tx.task.create({
      data: {
        id, ref, kind: "TASK", title: v.title, moduleId: t.moduleId, parentId: t.id, depth: t.depth + 1, sortOrder,
        ownerId: t.ownerId, ownerName: t.ownerName, milestoneId: t.milestoneId, plannedStart: t.plannedStart, plannedEnd: t.plannedEnd,
      },
    });
    const who = t.assignees.map((a) => a.userId);
    if (who.length) await tx.taskAssignee.createMany({ data: who.map((userId) => ({ taskId: id, userId })), skipDuplicates: true });
    return ref;
  });
  await audit("GRID_CREATE", { userId: user.id, entity: "Task", entityId: id, programId: program.id, ref, summary: `added subtask ${ref} "${v.title.slice(0, 60)}" under ${t.ref ?? t.title.slice(0, 40)}` });
  revalidatePath(`/tasks/${t.id}`);
  revalidatePath(`/programs/${program.code}/grid`);
  back({ saved: "1" });
}
