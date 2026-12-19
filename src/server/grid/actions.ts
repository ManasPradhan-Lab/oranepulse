"use server";
// Saves a batch of grid edits in one transaction: cell updates, new rows, indent/outdent, row order and deletes.
// Every row is checked against the permission matrix (O-level roles edit only their own tasks; structure changes need E).
import { cascadeAutoComplete } from "@/server/tasks/deps";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canEdit, canEditItem, canManageProgram, canView, roleIn } from "@/lib/permissions";
import { formatRef, nextRef, reserveRefs } from "@/lib/refs";
import { CF_SLOTS, isCf, MAX_DEPTH, parseCustom, rowErrors, STATUS_LABEL, type GridStatus } from "@/lib/grid";
import { formatDate } from "@/lib/dates";
import { isOnTask, splitOwners } from "@/lib/assignees";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const PatchZ = z.object({
  title: z.string().trim().min(1).max(500), owner: z.string().trim().max(120).nullable(), milestone: z.string().trim().max(20).nullable(),
  plannedStart: iso, plannedEnd: iso, actualStart: iso, actualEnd: iso,
  pct: z.number().min(0).max(1), status: z.enum(["NOT_STARTED", "IN_PROGRESS", "ON_HOLD", "COMPLETE"]),
  frd: z.string().trim().max(200).nullable(), gaps: z.string().trim().max(2000).nullable(), detail: z.string().trim().max(20000).nullable(),
  ...Object.fromEntries(Array.from({ length: CF_SLOTS }, (_, i) => [`cf${i + 1}`, z.string().max(500).nullable()])),
}).partial();
const SaveZ = z.object({
  program: z.string(),
  updates: z.array(z.object({ id: z.string(), patch: PatchZ })).max(20000),
  creates: z.array(z.object({ tempId: z.string(), moduleId: z.string(), parentId: z.string().nullable(), kind: z.enum(["TASK", "SECTION"]), depth: z.number().int().min(0).max(MAX_DEPTH), patch: PatchZ })).max(2000),
  moves: z.array(z.object({ id: z.string(), parentId: z.string().nullable(), depth: z.number().int().min(0).max(MAX_DEPTH), kind: z.enum(["TASK", "SECTION"]).optional() })).max(20000),
  order: z.record(z.string(), z.array(z.string())),
  deletes: z.array(z.string()).max(5000),
});
export type SavePayload = z.infer<typeof SaveZ>;
export type SaveResult = { ok: true; saved: number; created: Record<string, { id: string; ref: string | null }> } | { ok: false; error: string; rowErrors?: Record<string, string> };

const day = (s: string | null | undefined) => (s == null ? s : new Date(s + "T00:00:00Z"));
const show = (k: string, v: unknown) =>
  v == null || v === "" ? "blank" : k === "pct" ? `${Math.round(Number(v) * 100)}%` : k === "status" ? STATUS_LABEL[v as GridStatus] : v instanceof Date ? formatDate(v) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? formatDate(new Date(String(v) + "T00:00:00Z")) : String(v);
const FIELD: Record<string, string> = { title: "name", owner: "owner", milestone: "milestone", plannedStart: "planned start", plannedEnd: "planned end", actualStart: "actual start", actualEnd: "actual end", pct: "%", status: "status", frd: "FRD", gaps: "Gap IDs", detail: "description" };

export async function saveGrid(input: SavePayload): Promise<SaveResult> {
  const user = await requireUser();
  const p = SaveZ.safeParse(input);
  if (!p.success) return { ok: false, error: "The changes could not be read. Reload the grid and try again." };
  const v = p.data;
  const program = await db.program.findUnique({ where: { code: v.program } });
  if (!program) return { ok: false, error: "Program not found." };
  const role = roleIn(user, program.id);
  if (!role || !canView(role, "PLAN")) return { ok: false, error: "You cannot open this program's plan." };
  const structural = v.creates.length || v.moves.length || v.deletes.length || Object.keys(v.order).length;
  if (structural && !canEdit(role, "PLAN")) return { ok: false, error: "Only the plan editors (Program, Delivery Manager, Module Lead) can add, move or delete rows." };

  const tasks = await db.task.findMany({
    where: { module: { stream: { programId: program.id } } },
    select: { id: true, ref: true, kind: true, title: true, detail: true, ownerId: true, ownerName: true, coOwnerId: true, moduleId: true, parentId: true, depth: true, milestoneId: true, plannedStart: true, plannedEnd: true, actualStart: true, actualEnd: true, pctComplete: true, status: true, custom: true, assignees: { select: { userId: true } }, module: { select: { streamId: true } }, owner: { select: { name: true } }, milestone: { select: { code: true } }, frdId: true, frd: { select: { ref: true, title: true } }, gaps: { select: { gap: { select: { gapCode: true } } } } },
  });
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const modules = new Map((await db.module.findMany({ where: { stream: { programId: program.id } }, select: { id: true, streamId: true } })).map((m) => [m.id, m]));
  const milestones = await db.milestone.findMany({ where: { programId: program.id }, select: { id: true, code: true, streamId: true, moduleId: true } });
  // the module's own milestone first, then the stream's, then a program-wide one
  const msFor = (moduleId: string, streamId: string, code: string) => {
    const same = milestones.filter((m) => m.code.toUpperCase() === code);
    return same.find((m) => m.moduleId === moduleId) ?? same.find((m) => !m.moduleId && m.streamId === streamId) ?? same.find((m) => !m.moduleId && !m.streamId);
  };
  const users = await db.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  const fields = new Map((await db.customField.findMany({ where: { programId: program.id } })).map((f) => [`cf${f.slot}`, f]));
  const userByName = new Map(users.map((u) => [u.name.toLowerCase(), u.id]));

  const errs: Record<string, string> = {};
  const assign = new Map<string, string[]>(); // task id (or temp id) -> assignee user ids, from owner cells
  // FRD and Gap ID cells (Manas 19 Dec): FRD by reference (or title); Gap IDs from that FRD, else anywhere in the program
  const frds = await db.frd.findMany({ where: { module: { stream: { programId: program.id } } }, select: { id: true, ref: true, title: true, gaps: { select: { id: true, gapCode: true } } } });
  const frdKey = (f: { ref: string | null; title: string }) => (f.ref ?? f.title).slice(0, 60).toUpperCase();
  const frdFor = (code: string) => frds.find((f) => frdKey(f) === code.trim().toUpperCase()) ?? frds.find((f) => f.title.trim().toUpperCase() === code.trim().toUpperCase());
  const gapLinks = new Map<string, string[]>(); // task id (or temp id) -> gap ids
  const toData = (moduleId: string, streamId: string, patch: z.infer<typeof PatchZ>, key: string, custom?: Prisma.JsonValue, currentFrd?: string | null) => {
    const data: Prisma.TaskUncheckedUpdateInput = {};
    // Custom fields (cf1..cf10) merge into Task.custom, keyed by slot.
    const cf = Object.entries(patch).filter(([k]) => isCf(k));
    if (cf.length) {
      const next: Record<string, unknown> = { ...((custom && typeof custom === "object" && !Array.isArray(custom) ? custom : {}) as Record<string, unknown>) };
      for (const [k, raw] of cf) {
        const f = fields.get(k);
        if (!f) { errs[key] = "That custom field no longer exists. Reload the grid."; continue; }
        const r = parseCustom(f.type, String(raw ?? ""));
        if ("error" in r) { errs[key] = `${f.label}: ${r.error}`; continue; }
        if (r.value == null) delete next[String(f.slot)]; else next[String(f.slot)] = r.value;
      }
      data.custom = Object.keys(next).length ? (next as Prisma.InputJsonValue) : Prisma.JsonNull;
    }
    if (patch.title !== undefined) data.title = patch.title;
    if (patch.detail !== undefined) data.detail = patch.detail || null;
    let frdId: string | null | undefined = undefined;
    if (patch.frd !== undefined) {
      const f = patch.frd ? frdFor(patch.frd) : null;
      if (patch.frd && !f) errs[key] = `No FRD "${patch.frd}" in this program.`;
      else { frdId = f?.id ?? null; data.frdId = frdId; }
    }
    if (patch.gaps !== undefined) {
      const codes = [...new Set((patch.gaps ?? "").split(/[,;]/).map((x) => x.split("·")[0].trim().toUpperCase()).filter(Boolean))];
      const inFrd = frdId ? frds.find((f) => f.id === frdId) : frdId === undefined && currentFrd ? frds.find((f) => f.id === currentFrd) : undefined;
      const ids: string[] = []; const bad: string[] = [];
      for (const c of codes) {
        const g = inFrd?.gaps.find((x) => x.gapCode.toUpperCase() === c) ?? (inFrd ? undefined : frds.flatMap((f) => f.gaps).find((x) => x.gapCode.toUpperCase() === c));
        if (g) ids.push(g.id); else bad.push(c);
      }
      if (bad.length) errs[key] = `Gap ID ${bad.join(", ")} not found${inFrd ? ` in ${inFrd.ref ?? inFrd.title}` : ""}.`;
      else {
        gapLinks.set(key, ids);
        // a Gap picked without an FRD sets the FRD
        if (ids.length && !inFrd && data.frdId === undefined) data.frdId = frds.find((f) => f.gaps.some((x) => x.id === ids[0]))?.id ?? null;
      }
    }
    if (patch.owner !== undefined) {
      // "A / B" assigns both (Manas, 18 Dec): the first known person leads, everyone known is an assignee.
      const ids = splitOwners(patch.owner).map((n) => userByName.get(n.toLowerCase())).filter((x): x is string => !!x);
      data.ownerName = patch.owner; data.ownerId = ids[0] ?? null;
      assign.set(key, [...new Set(ids)]);
    }
    if (patch.milestone !== undefined) {
      if (!patch.milestone) data.milestoneId = null;
      else { const m = msFor(moduleId, streamId, patch.milestone.toUpperCase()); if (m) data.milestoneId = m.id; else errs[key] = `No milestone ${patch.milestone} for this module or stream.`; }
    }
    for (const k of ["plannedStart", "plannedEnd", "actualStart", "actualEnd"] as const) if (patch[k] !== undefined) data[k] = day(patch[k]);
    if (patch.pct !== undefined) data.pctComplete = patch.pct;
    if (patch.status !== undefined) data.status = patch.status;
    return data;
  };

  // ---- updates: per-row permission and date checks
  type Log = { kind: "CREATE" | "UPDATE" | "DELETE"; ref: string | null; entityId: string; summary: string };
  const logs: Log[] = [];
  const updates: { id: string; data: Prisma.TaskUncheckedUpdateInput }[] = [];
  for (const u of v.updates) {
    const t = byId.get(u.id);
    if (!t) { errs[u.id] = "Row no longer exists (deleted by someone else?)."; continue; }
    const owns = isOnTask(t, user.id);
    if (!canEditItem(role, "PLAN", owns)) { errs[u.id] = `You can edit only your own tasks (${t.ref ?? t.title}).`; continue; }
    const patch = t.kind === "SECTION" ? { title: u.patch.title } : u.patch;
    const data = toData(t.moduleId, t.module.streamId, patch, u.id, t.custom, t.frdId);
    const merged = {
      plannedStart: patch.plannedStart !== undefined ? patch.plannedStart : t.plannedStart?.toISOString().slice(0, 10) ?? null,
      plannedEnd: patch.plannedEnd !== undefined ? patch.plannedEnd : t.plannedEnd?.toISOString().slice(0, 10) ?? null,
      actualStart: patch.actualStart !== undefined ? patch.actualStart : t.actualStart?.toISOString().slice(0, 10) ?? null,
      actualEnd: patch.actualEnd !== undefined ? patch.actualEnd : t.actualEnd?.toISOString().slice(0, 10) ?? null,
    };
    const re = rowErrors(merged);
    if (re.length) { errs[u.id] = `${t.ref ?? t.title}: ${re.join(" ")}`; continue; }
    const cur = (t.custom && typeof t.custom === "object" ? t.custom : {}) as Record<string, unknown>;
    const before: Record<string, unknown> = { ...Object.fromEntries([...fields].map(([k, f]) => [k, cur[String(f.slot)] ?? null])), title: t.title, detail: t.detail ?? null, frd: t.frd ? (t.frd.ref ?? t.frd.title) : null, gaps: t.gaps.map((g) => g.gap.gapCode).join(", ") || null, owner: t.owner?.name ?? t.ownerName, milestone: t.milestone?.code ?? null, plannedStart: t.plannedStart, plannedEnd: t.plannedEnd, actualStart: t.actualStart, actualEnd: t.actualEnd, pct: t.pctComplete, status: t.status };
    const diffs = Object.entries(patch).filter(([k, val]) => show(k, before[k]) !== show(k, val)).map(([k, val]) => (k === "detail" ? "description" : `${FIELD[k] ?? fields.get(k)?.label ?? k} ${show(k, before[k])} → ${show(k, val)}`));
    if (!diffs.length) continue;
    updates.push({ id: t.id, data });
    logs.push({ kind: "UPDATE", ref: t.ref, entityId: t.id, summary: `changed ${t.ref ?? `"${t.title.slice(0, 40)}"`}: ${diffs.join(", ")}`.slice(0, 1000) });
  }

  // ---- creates: validate module and parent (parent may be another new row)
  const newIds = new Map<string, string>();
  for (const c of v.creates) newIds.set(c.tempId, `${program.id}.N-${randomUUID().slice(0, 8)}`);
  const resolve = (id: string | null) => (id == null ? null : newIds.get(id) ?? id);
  for (const c of v.creates) {
    if (!modules.has(c.moduleId)) errs[c.tempId] = "Unknown module.";
    if (c.kind === "TASK" && !c.patch.title) errs[c.tempId] = "A new row needs a task name.";
  }
  for (const m of v.moves) if (!byId.has(m.id) && !newIds.has(m.id)) errs[m.id] = "Row no longer exists.";
  for (const id of v.deletes) {
    const t = byId.get(id);
    if (t && !t.parentId && t.kind === "SECTION" && tasks.some((x) => x.parentId === id && !v.deletes.includes(x.id) && !v.moves.some((m) => m.id === x.id && m.parentId !== id))) errs[id] = `Delete the rows under "${t.title.slice(0, 40)}" first.`;
  }
  if (Object.keys(errs).length) return { ok: false, error: `${Object.keys(errs).length} row(s) could not be saved. Nothing was saved.`, rowErrors: errs };

  const created: Record<string, { id: string; ref: string | null }> = {};
  try {
    await db.$transaction(async (tx) => {
      for (const u of updates) await tx.task.update({ where: { id: u.id }, data: u.data });
      // Rows set to Complete in this save complete the tasks waiting on them with auto-complete.
      const completed = updates.filter((u) => (u.data.status === "COMPLETE" || u.data.pctComplete === 1) && byId.get(u.id)?.status !== "COMPLETE").map((u) => u.id);
      for (const a of await cascadeAutoComplete(tx, completed)) logs.push({ kind: "UPDATE", ref: a.ref, entityId: a.taskId, summary: a.summary });
      const taskCreates = v.creates.filter((c) => c.kind === "TASK");
      let n = taskCreates.length ? await reserveRefs(tx, program.id, "TSK", taskCreates.length) : 0;
      // parents before children so the foreign key holds
      const pending = [...v.creates];
      for (let guard = 0; pending.length && guard < 10; guard++) {
        for (const c of [...pending]) {
          const parent = resolve(c.parentId);
          if (parent && newIds.has(c.parentId!) && pending.some((x) => x.tempId === c.parentId)) continue;
          const id = newIds.get(c.tempId)!;
          const ref = c.kind === "TASK" ? formatRef(program.number, "TSK", n++) : null;
          const data = toData(c.moduleId, modules.get(c.moduleId)!.streamId, c.patch, c.tempId) as Prisma.TaskUncheckedCreateInput;
          created[c.tempId] = { id, ref };
          await tx.task.create({ data: { ...data, id, ref, kind: c.kind, title: c.patch.title ?? "New section", moduleId: c.moduleId, parentId: parent, depth: c.kind === "SECTION" ? 0 : c.depth } });
          logs.push({ kind: "CREATE", ref, entityId: id, summary: `added ${c.kind === "SECTION" ? "section" : "task"} ${ref ?? ""} "${(c.patch.title ?? "").slice(0, 60)}"` });
          pending.splice(pending.indexOf(c), 1);
        }
      }
      for (const [k, ids] of gapLinks) {
        const id = resolve(k)!;
        await tx.taskGap.deleteMany({ where: { taskId: id } });
        if (ids.length) await tx.taskGap.createMany({ data: ids.map((gapId) => ({ taskId: id, gapId })), skipDuplicates: true });
      }
      for (const [k, ids] of assign) {
        const id = resolve(k)!;
        await tx.taskAssignee.deleteMany({ where: { taskId: id } });
        if (ids.length) await tx.taskAssignee.createMany({ data: ids.map((userId) => ({ taskId: id, userId })), skipDuplicates: true });
      }
      for (const m of v.moves) {
        const id = resolve(m.id)!;
        const t = byId.get(id);
        // Section <-> Task by indent/outdent (Manas 19 Dec); a section that becomes a task gets a task number
        const kindChange = m.kind && t && m.kind !== (t.kind === "SECTION" ? "SECTION" : "TASK") ? m.kind : undefined;
        const ref = kindChange === "TASK" && !t?.ref ? await nextRef(tx, program.id, "TSK") : undefined;
        await tx.task.update({ where: { id }, data: { parentId: resolve(m.parentId), depth: m.depth, ...(kindChange ? { kind: kindChange } : {}), ...(ref ? { ref } : {}) } });
        if (t && kindChange) logs.push({ kind: "UPDATE", ref: ref ?? t.ref, entityId: id, summary: `made "${t.title.slice(0, 40)}" a ${kindChange === "SECTION" ? "section" : "task"}` });
        else if (t && t.depth !== m.depth) logs.push({ kind: "UPDATE", ref: t.ref, entityId: id, summary: `${m.depth > t.depth ? "indented" : "outdented"} ${t.ref ?? `"${t.title.slice(0, 40)}"`}` });
      }
      for (const [moduleId, ids] of Object.entries(v.order)) {
        if (!modules.has(moduleId)) continue;
        for (let i = 0; i < ids.length; i++) await tx.task.updateMany({ where: { id: resolve(ids[i])!, moduleId }, data: { sortOrder: (i + 1) * 10 } });
      }
      // deepest first so children go before their parents
      const del = v.deletes.map((id) => byId.get(id)).filter((t): t is NonNullable<typeof t> => !!t).sort((a, b) => b.depth - a.depth);
      for (const t of del) {
        await tx.taskGap.deleteMany({ where: { taskId: t.id } });
        await tx.taskLink.deleteMany({ where: { taskId: t.id } });
        await tx.task.updateMany({ where: { parentId: t.id }, data: { parentId: t.parentId } });
        await tx.task.delete({ where: { id: t.id } });
        logs.push({ kind: "DELETE", ref: t.ref, entityId: t.id, summary: `deleted ${t.ref ?? "section"} "${t.title.slice(0, 60)}"` });
      }
      if (logs.length)
        await tx.auditLog.createMany({ data: logs.map((l) => ({ action: `GRID_${l.kind}`, userId: user.id, entity: "Task", entityId: l.entityId, programId: program.id, kind: l.kind, ref: l.ref, summary: l.summary })) });
    }, { timeout: 120_000 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/foreign key|violates|P2003/i.test(msg)) return { ok: false, error: "A row you deleted still has timesheet hours, dependencies or meeting actions. Set it to Complete or On Hold instead." };
    console.error("[grid] save failed", e);
    return { ok: false, error: "Saving failed. Nothing was saved." };
  }
  revalidatePath(`/programs/${program.code}/grid`);
  return { ok: true, saved: logs.length, created };
}

// ---------------------------------------------------------------- saved views
const ViewZ = z.object({
  streamId: z.string().optional(), moduleId: z.string().optional(), status: z.string().optional(), owner: z.string().optional(), q: z.string().max(200).optional(),
  sort: z.object({ col: z.string(), dir: z.enum(["asc", "desc"]) }).nullable().optional(), hidden: z.array(z.string()).optional(),
});
export type ViewConfig = z.infer<typeof ViewZ>;

async function programRole(code: string) {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  const role = program && roleIn(user, program.id);
  if (!program || !role) throw new Error("Program not found");
  return { user, program, role };
}

export async function saveView(code: string, name: string, shared: boolean, config: ViewConfig, viewId?: string) {
  const { user, program, role } = await programRole(code);
  const c = ViewZ.parse(config);
  const nm = name.trim().slice(0, 60);
  if (!nm) return { ok: false as const, error: "Give the view a name." };
  const pub = shared && canManageProgram(role);
  if (viewId) {
    const v = await db.gridView.findUnique({ where: { id: viewId } });
    if (!v || v.programId !== program.id || (v.ownerId !== user.id && !canManageProgram(role))) return { ok: false as const, error: "You can change only your own views." };
    await db.gridView.update({ where: { id: viewId }, data: { name: nm, shared: pub, config: c } });
    return { ok: true as const, id: viewId };
  }
  const v = await db.gridView.create({ data: { programId: program.id, ownerId: user.id, name: nm, shared: pub, config: c } });
  return { ok: true as const, id: v.id };
}

export async function deleteView(code: string, viewId: string) {
  const { user, program, role } = await programRole(code);
  const v = await db.gridView.findUnique({ where: { id: viewId } });
  if (!v || v.programId !== program.id || (v.ownerId !== user.id && !canManageProgram(role))) return { ok: false as const };
  await db.gridViewDefault.deleteMany({ where: { viewId } });
  await db.gridView.delete({ where: { id: viewId } });
  return { ok: true as const };
}

export async function setDefaultView(code: string, viewId: string | null) {
  const { user, program } = await programRole(code);
  if (!viewId) await db.gridViewDefault.deleteMany({ where: { userId: user.id, programId: program.id } });
  else await db.gridViewDefault.upsert({ where: { userId_programId: { userId: user.id, programId: program.id } }, update: { viewId }, create: { userId: user.id, programId: program.id, viewId } });
  return { ok: true as const };
}
