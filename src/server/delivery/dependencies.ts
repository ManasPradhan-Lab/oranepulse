"use server";
// Dependencies: what the plan waits on (customer, internal, contractor), escalation matrix, search-to-link tasks.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { cascadeAutoComplete } from "@/server/tasks/deps";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { readTable } from "@/lib/tabular";
import { SIDES, parseSide } from "@/lib/delivery";
import { back, programAction } from "./context";
import { logNote } from "./log";
import { DEP_COLUMNS } from "./columns";

const opt = z.string().optional().transform((s) => (s?.trim() ? s.trim() : null));
const isoOpt = z.string().optional().transform((s) => (s ? new Date(s + "T00:00:00Z") : null));
const list = (code: string) => `/programs/${code}/dependencies`;
const one = (code: string, id: string) => `/programs/${code}/dependencies/${encodeURIComponent(id)}`;
const codes = (s: string | null) => (s ? [...new Set(s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean))] : []);

const Fields = z.object({
  description: z.string().trim().min(1).max(1000), ownerSide: z.enum(SIDES), requestType: opt, stream: opt, module: opt,
  internalOwner: opt, ownerId: opt, customerOwner: opt, raisedOn: isoOpt, neededBy: isoOpt, gaps: opt, itemsCovered: z.string().max(4000).optional().transform((s) => (s?.trim() ? s.trim() : null)),
});

async function checkOwner(programId: string, ownerId: string | null) {
  if (!ownerId) return;
  const m = await db.membership.findUnique({ where: { userId_programId: { userId: ownerId, programId } } });
  if (!m) throw new Error("Owner is not a member of this program");
}

async function load(id: string) {
  const d = await db.dependency.findUniqueOrThrow({ where: { id } });
  const ctx = await programAction(d.programId);
  const mine = d.ownerId === ctx.user.id;
  return { d, ...ctx, canChange: ctx.may.dep.edit || (ctx.may.dep.ownOnly && mine) };
}

export async function createDependency(form: FormData) {
  const v = Fields.extend({ programId: z.string() }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.dep.edit) throw new Error("Not allowed");
  await checkOwner(program.id, v.ownerId);
  if (v.raisedOn && v.neededBy && v.neededBy < v.raisedOn) back(list(program.code), { e: "Needed By is before Raised On." });
  const { gaps, programId, ...rest } = v;
  const d = await db.$transaction(async (tx) => tx.dependency.create({
    data: {
      id: `DEP-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, programId, "DEP"), programId, ...rest,
      owner: rest.ownerSide === "CUSTOMER" ? rest.customerOwner : rest.internalOwner,
      raisedOn: rest.raisedOn ?? new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z"), linkedGapCodes: codes(gaps),
    },
  }));
  await logNote({ programId, entity: "DEPENDENCY", entityId: d.id, userId: user.id, kind: "STATUS", text: "Raised." });
  revalidatePath(list(program.code));
  back(one(program.code, d.id), { ok: `${d.ref} raised.` });
}

export async function updateDependency(form: FormData) {
  const v = Fields.extend({ id: z.string() }).parse(Object.fromEntries(form));
  const { d, program, canChange } = await load(v.id);
  if (!canChange) throw new Error("Not allowed");
  await checkOwner(program.id, v.ownerId);
  if (v.raisedOn && v.neededBy && v.neededBy < v.raisedOn) back(one(program.code, d.id), { e: "Needed By is before Raised On." });
  const { gaps, id, ...rest } = v;
  await db.dependency.update({ where: { id }, data: { ...rest, owner: rest.ownerSide === "CUSTOMER" ? rest.customerOwner : rest.internalOwner, linkedGapCodes: codes(gaps) } });
  revalidatePath(one(program.code, d.id));
  back(one(program.code, d.id), { ok: "Saved." });
}

/** Mark Received (closes) or Reopen, with an optional comment in the log. */
export async function setDependencyStatus(form: FormData) {
  const v = z.object({ id: z.string(), status: z.enum(["OPEN", "CLOSED"]), comment: opt }).parse(Object.fromEntries(form));
  const { d, program, user, canChange } = await load(v.id);
  if (!canChange) throw new Error("Not allowed");
  if (d.status === v.status) back(one(program.code, d.id), { e: `Already ${v.status === "OPEN" ? "open" : "closed"}.` });
  await db.$transaction(async (tx) => {
    await tx.dependency.update({ where: { id: d.id }, data: { status: v.status, closedOn: v.status === "CLOSED" ? new Date() : null } });
    await logNote({ programId: program.id, entity: "DEPENDENCY", entityId: d.id, userId: user.id, kind: "STATUS", text: `${v.status === "CLOSED" ? "Received, closed" : "Reopened"}${v.comment ? `: ${v.comment}` : "."}` }, tx);
    if (v.status !== "CLOSED") return [];
    // A task held only by this customer dependency (its task blockers already done, auto-complete on) completes now.
    const held = (await tx.dependencyTask.findMany({ where: { dependencyId: d.id }, select: { taskId: true } })).map((x) => x.taskId).concat(d.taskId ? [d.taskId] : []);
    const doneBlockers = await tx.taskDependency.findMany({ where: { taskId: { in: held }, autoComplete: true, blocker: { status: "COMPLETE" } }, select: { blockerId: true } });
    return cascadeAutoComplete(tx, [...new Set(doneBlockers.map((x) => x.blockerId))]);
  }).then(async (auto) => {
    for (const a of auto) await audit("TASK_AUTO_COMPLETED", { userId: user.id, entity: "Task", entityId: a.taskId, programId: program.id, ref: a.ref, summary: a.summary });
  });
  await audit(v.status === "CLOSED" ? "DEPENDENCY_CLOSED" : "DEPENDENCY_REOPENED", { userId: user.id, entity: "Dependency", entityId: d.id, detail: { ref: d.ref } });
  revalidatePath(list(program.code));
  back(one(program.code, d.id), { ok: v.status === "CLOSED" ? `${d.ref} marked received.` : `${d.ref} reopened.` });
}

export async function linkDependencyTask(form: FormData) {
  const v = z.object({ id: z.string(), taskId: z.string() }).parse(Object.fromEntries(form));
  const { d, program, user, canChange } = await load(v.id);
  if (!canChange) throw new Error("Not allowed");
  if (!v.taskId) back(one(program.code, d.id), { e: "Pick a task from the list." });
  const t = await db.task.findUnique({ where: { id: v.taskId }, include: { module: { include: { stream: true } } } });
  if (!t || t.module.stream.programId !== program.id) throw new Error("Task not found");
  await db.$transaction([
    db.dependencyTask.upsert({ where: { dependencyId_taskId: { dependencyId: d.id, taskId: t.id } }, update: {}, create: { dependencyId: d.id, taskId: t.id } }),
    ...(d.taskId ? [] : [db.dependency.update({ where: { id: d.id }, data: { taskId: t.id } })]),
  ]);
  await logNote({ programId: program.id, entity: "DEPENDENCY", entityId: d.id, userId: user.id, kind: "LINK", text: `Blocks task ${t.ref ?? t.id} ${t.title}.` });
  back(one(program.code, d.id), { ok: "Task linked." });
}

export async function unlinkDependencyTask(form: FormData) {
  const v = z.object({ id: z.string(), taskId: z.string() }).parse(Object.fromEntries(form));
  const { d, program, user, canChange } = await load(v.id);
  if (!canChange) throw new Error("Not allowed");
  await db.$transaction(async (tx) => {
    await tx.dependencyTask.deleteMany({ where: { dependencyId: d.id, taskId: v.taskId } });
    if (d.taskId === v.taskId) {
      const other = await tx.dependencyTask.findFirst({ where: { dependencyId: d.id } });
      await tx.dependency.update({ where: { id: d.id }, data: { taskId: other?.taskId ?? null } });
    }
  });
  await logNote({ programId: program.id, entity: "DEPENDENCY", entityId: d.id, userId: user.id, kind: "LINK", text: `Unlinked task ${v.taskId}.` });
  back(one(program.code, d.id), { ok: "Task unlinked." });
}

/** Escalation matrix: rows level[i], daysLate[i], notify[i], enabled[i]. */
export async function saveEscalation(form: FormData) {
  const programId = z.string().parse(form.get("programId"));
  const { program, may, user } = await programAction(programId);
  if (!may.dep.matrix) throw new Error("Not allowed");
  const levels = form.getAll("level").map(String);
  const rows = levels.map((level, i) => ({
    level: level.trim().toUpperCase().slice(0, 6), daysLate: Number(form.getAll("daysLate")[i]), notify: String(form.getAll("notify")[i] ?? "").trim().slice(0, 200),
    enabled: form.getAll("enabled").map(String).includes(String(i)),
  })).filter((r) => r.level);
  if (rows.some((r) => !Number.isInteger(r.daysLate) || r.daysLate < 0 || r.daysLate > 365)) back(list(program.code), { e: "Days past Needed By must be a whole number from 0 to 365." });
  if (new Set(rows.map((r) => r.level)).size !== rows.length) back(list(program.code), { e: "Each level may appear once." });
  await db.$transaction([
    db.escalationRule.deleteMany({ where: { programId } }),
    db.escalationRule.createMany({ data: rows.map((r) => ({ ...r, programId })) }),
  ]);
  await audit("ESCALATION_MATRIX_SAVED", { userId: user.id, entity: "Program", entityId: programId, detail: rows });
  revalidatePath(list(program.code));
  back(list(program.code), { ok: "Escalation matrix saved. Levels are recalculated." });
}

export async function importDependencies(form: FormData) {
  const programId = z.string().parse(form.get("programId"));
  const { program, may, user } = await programAction(programId);
  if (!may.dep.edit) throw new Error("Not allowed");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) back(list(program.code), { e: "Choose a file to import." });
  const { rows, missing } = await readTable(file as File, DEP_COLUMNS).catch((e: Error) => back(list(program.code), { e: e.message }));
  if (missing.length) back(list(program.code), { e: `Missing column: ${missing.join(", ")}. Download the template for the layout.` });
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    const raisedOn = r.raisedOn ? parseDateInput(r.raisedOn) : null, neededBy = r.neededBy ? parseDateInput(r.neededBy) : null;
    if ((r.raisedOn && !raisedOn) || (r.neededBy && !neededBy)) { errors.push(`Row ${line}: date not understood`); continue; }
    const side = parseSide(r.side);
    const data = {
      description: r.description.slice(0, 1000), ownerSide: side, requestType: r.requestType || null, stream: r.stream || null, module: r.module || null,
      internalOwner: r.internalOwner || null, customerOwner: r.customerOwner || null, owner: (side === "CUSTOMER" ? r.customerOwner : r.internalOwner) || null,
      linkedGapCodes: codes(r.gaps), raisedOn, neededBy, status: /^clos|^done|^rec/i.test(r.status) ? "CLOSED" : "OPEN", ...(r.log ? { log: r.log } : {}),
    };
    const ex = r.ref ? await db.dependency.findFirst({ where: { programId, ref: r.ref } }) : null;
    if (r.ref && !ex) { errors.push(`Row ${line}: ${r.ref} not found (leave the ID empty for a new one)`); continue; }
    if (ex) { await db.dependency.update({ where: { id: ex.id }, data }); updated++; }
    else {
      await db.$transaction(async (tx) => tx.dependency.create({ data: { id: `DEP-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, programId, "DEP"), programId, ...data } }));
      added++;
    }
  }
  await audit("DEPENDENCIES_IMPORTED", { userId: user.id, entity: "Program", entityId: programId, detail: { added, updated, errors: errors.length } });
  revalidatePath(list(program.code));
  back(list(program.code), errors.length
    ? { e: `Imported ${added} new and ${updated} updated. ${errors.length} rows skipped: ${errors.slice(0, 3).join("; ")}${errors.length > 3 ? " …" : ""}` }
    : { ok: `Imported ${added} new and ${updated} updated dependencies.` });
}
