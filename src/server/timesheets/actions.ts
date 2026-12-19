"use server";
// Timesheets (2001-TS-0001): person -> Program Manager -> HR -> Finance. Rules: src/lib/people.ts (canTsAction).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { roleIn } from "@/lib/permissions";
import { getOptions } from "@/server/masters/options";
import { addDaysIso, canTsAction, isoDay, TS_ACTIONS, tsNext, utcDate, weekStart, type TsAction, type TsStatus } from "@/lib/people";
import { todayIso } from "@/server/people/context";
import { assignedTo } from "@/lib/assignees";

const go = (id: string, q = ""): never => redirect(`/timesheets/${id}${q ? "?" + q : ""}`);

/** Creates (or opens) the person's draft for a week, pre-filled from their planned tasks x allocation. */
export async function startTimesheet(form: FormData) {
  const user = await requireUser();
  const res = await db.resource.findUnique({ where: { userId: user.id }, include: { allocations: true } });
  if (!res) redirect("/timesheets?e=" + encodeURIComponent("You are not on the resource list yet. Ask HR to add you."));
  if (res!.generalManagement) redirect("/timesheets?e=" + encodeURIComponent("You are General Management: no timesheet needed. Your salary is company overhead."));
  const programId = String(form.get("programId") || res!.allocations[0]?.programId || "");
  if (!res!.allocations.some((a) => a.programId === programId)) redirect("/timesheets?e=" + encodeURIComponent("You are not allocated to that program."));
  const wk = weekStart(String(form.get("week") || todayIso()));
  const existing = await db.timesheet.findUnique({ where: { resourceId_programId_weekStart: { resourceId: res!.id, programId, weekStart: utcDate(wk) } } });
  if (existing) go(existing.id);
  const alloc = res!.allocations.find((a) => a.programId === programId)!.pct;
  const sat = addDaysIso(wk, 5);
  const tasks = await db.task.findMany({
    where: { kind: "TASK", status: { not: "COMPLETE" }, module: { stream: { programId } }, ...assignedTo(user.id), plannedStart: { lte: utcDate(sat) }, plannedEnd: { gte: utcDate(wk) } },
    orderBy: { plannedEnd: "asc" }, take: 6,
  });
  const perDay = Math.round(((8 * alloc) / 100 / Math.max(1, tasks.length)) * 2) / 2;
  const firstCat = tasks.length ? null : (await getOptions("tsCategory"))[0] ?? null;
  const id = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, programId, "TS");
    const s = await tx.timesheet.create({ data: { ref, resourceId: res!.id, programId, weekStart: utcDate(wk) } });
    const lines = tasks.length
      ? tasks.map((t, i) => ({ timesheetId: s.id, taskId: t.id, hours: [perDay, perDay, perDay, perDay, perDay, 0], sortOrder: i }))
      : [{ timesheetId: s.id, category: firstCat, hours: [0, 0, 0, 0, 0, 0], sortOrder: 0 }];
    await tx.timesheetLine.createMany({ data: lines });
    await tx.timesheetLog.create({ data: { timesheetId: s.id, byName: "Pulse", action: "CREATED", comment: `Draft from ${tasks.length} planned task(s) at ${alloc}%` } });
    return s.id;
  });
  go(id);
}

async function ownDraft(id: string) {
  const user = await requireUser();
  const s = await db.timesheet.findUnique({ where: { id }, include: { resource: true, lines: true } });
  if (!s || s.resource.userId !== user.id) throw new Error("Not your timesheet");
  if (!["DRAFT", "REJECTED"].includes(s.status)) go(id, "e=" + encodeURIComponent("Submitted timesheets cannot be changed."));
  return { user, s };
}

export async function saveTimesheet(form: FormData) {
  const id = String(form.get("id"));
  const { s, user } = await ownDraft(id);
  for (const l of s.lines) {
    const hours = [0, 1, 2, 3, 4, 5].map((i) => { const n = Number(form.get(`h_${l.id}_${i}`) || 0); return Number.isFinite(n) ? Math.max(0, Math.min(24, Math.round(n * 4) / 4)) : 0; });
    await db.timesheetLine.update({ where: { id: l.id }, data: { hours, note: String(form.get(`n_${l.id}`) ?? "").slice(0, 300) || null } });
  }
  const add = String(form.get("add") || "");
  if (add) {
    const isCat = (await getOptions("tsCategory")).includes(add);
    const task = isCat ? null : await db.task.findFirst({ where: { id: add, module: { stream: { programId: s.programId } } } });
    if (isCat || task) await db.timesheetLine.create({ data: { timesheetId: id, category: isCat ? add : null, taskId: task?.id ?? null, hours: [0, 0, 0, 0, 0, 0], sortOrder: s.lines.length } });
  }
  const remove = String(form.get("remove") || "");
  if (remove && s.lines.some((l) => l.id === remove)) await db.timesheetLine.delete({ where: { id: remove } });
  if (form.get("submit") === "1") return move(id, "SUBMIT", "", user.id);
  revalidatePath(`/timesheets/${id}`);
  go(id, "ok=Saved");
}

export async function timesheetAction(form: FormData) {
  const user = await requireUser();
  const action = String(form.get("action")) as TsAction;
  if (!TS_ACTIONS.includes(action)) throw new Error("Bad action");
  return move(String(form.get("id")), action, String(form.get("comment") ?? "").slice(0, 500), user.id);
}

async function move(id: string, action: TsAction, comment: string, userId: string) {
  const user = await requireUser();
  const s = await db.timesheet.findUniqueOrThrow({ where: { id }, include: { resource: true, lines: true } });
  const ok = canTsAction(action, s.status as TsStatus, { isOwner: s.resource.userId === user.id, programRole: roleIn(user, s.programId), orgRole: user.orgRole });
  if (!ok) throw new Error("You cannot do that on this timesheet.");
  if ((action === "REJECT" || action.endsWith("RETURN")) && !comment) go(id, "e=" + encodeURIComponent("Say why it goes back."));
  const to = tsNext(action);
  const n = await db.timesheet.updateMany({
    where: { id, status: s.status },
    data: { status: to, ...(action === "PROCESS" ? { payBatch: `PAY-${isoDay(s.weekStart).slice(0, 7)}-${Number(isoDay(s.weekStart).slice(8)) > 15 ? 2 : 1}` } : {}) },
  });
  if (n.count !== 1) go(id, "e=" + encodeURIComponent("Someone else just changed this timesheet."));
  await db.timesheetLog.create({ data: { timesheetId: id, byId: userId, byName: user.name, action, comment: comment || null } });
  // Program Manager approval: hours become task actuals (actual start is set where it was empty).
  if (action === "APPROVE") {
    for (const l of s.lines.filter((x) => x.taskId && x.hours.some((h) => h > 0))) {
      const first = l.hours.findIndex((h) => h > 0);
      await db.task.updateMany({ where: { id: l.taskId!, actualStart: null }, data: { actualStart: utcDate(addDaysIso(isoDay(s.weekStart), first)) } });
    }
  }
  await audit(`TS_${action}`, { userId, entity: "Timesheet", entityId: id, programId: s.programId, ref: s.ref, detail: { ref: s.ref, to }, summary: `changed ${s.ref} (${s.resource.name}): status ${s.status.replace("_", " ")} → ${to.replace("_", " ")}` });
  revalidatePath("/timesheets");
  go(id, "ok=" + encodeURIComponent(`${s.ref}: ${to.replace("_", " ").toLowerCase()}.`));
}
