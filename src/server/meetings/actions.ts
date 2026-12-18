"use server";
// Meetings v2 server actions. Every action re-reads the meeting and checks meetingRights on the server.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { sendMail } from "@/lib/mail";
import { nextRef } from "@/lib/refs";
import { formatDate } from "@/lib/dates";
import { canEdit, canEditItem, roleIn } from "@/lib/permissions";
import { canCreateMeeting, meetingRights } from "./access";
import { FREQS, recurText, timeOf, toIcs } from "./recurrence";
import { actionModuleCode, programM6 } from "@/server/settings/m6";
import { isOnTask } from "@/lib/assignees";
import { cascadeAutoComplete } from "@/server/tasks/deps";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoOrEmpty = z.union([z.literal(""), iso]).optional().transform((s) => (s ? new Date(s + "T00:00:00Z") : null));

const Details = z.object({
  title: z.string().trim().min(2, "Give the meeting a title.").max(200),
  category: z.string().trim().min(1).max(40),
  date: iso,
  time: z.string().regex(/^\d{2}:\d{2}$/, "Pick a start time."),
  durationMin: z.coerce.number().int().min(5).max(600),
  recurFreq: z.enum(FREQS as [string, ...string[]]),
  recurEvery: z.coerce.number().int().min(1).max(12).catch(1),
  recurUntil: isoOrEmpty,
  location: z.string().trim().max(200).optional(),
  tags: z.string().max(300).optional(),
  customer: z.literal("on").optional(),
});

function readDetails(form: FormData) {
  const v = Details.parse(Object.fromEntries(form));
  const start = new Date(`${v.date}T${v.time}:00Z`); // floating wall-clock time (see recurrence.ts)
  const recurDays = form.getAll("recurDays").map(Number).filter((n) => n >= 0 && n <= 6);
  if (v.recurUntil && v.recurUntil < new Date(v.date + "T00:00:00Z")) throw new Error("Repeat Until is before the first meeting.");
  return {
    title: v.title, category: v.category, start, durationMin: v.durationMin,
    recurFreq: v.recurFreq, recurEvery: v.recurEvery, recurDays: v.recurFreq === "WEEKLY" ? recurDays : [], recurUntil: v.recurFreq === "NONE" ? null : v.recurUntil,
    location: v.location || null, customer: v.customer === "on",
    tags: (v.tags ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12),
    moduleCodes: form.getAll("modules").map(String).filter((s) => /^[A-Z0-9/]{1,12}$/i.test(s)),
  };
}

async function load(user: CurrentUser, id: string, need: "view" | "edit" = "edit") {
  const m = await db.meeting.findUnique({ where: { id }, include: { attendees: true, actions: true } });
  if (!m) throw new Error("Meeting not found");
  const r = meetingRights(user, m);
  if (!r[need]) throw new Error("Not allowed");
  return { m, r };
}

const back = (id: string, q = "") => { revalidatePath("/meetings"); revalidatePath(`/meetings/${id}`); redirect(`/meetings/${id}${q}`); };
const fail = (path: string, e: unknown): never => redirect(`${path}${path.includes("?") ? "&" : "?"}e=${encodeURIComponent(e instanceof z.ZodError ? e.issues[0]?.message ?? "Check the form." : e instanceof Error ? e.message : "Something went wrong.")}`);

export async function createMeeting(form: FormData) {
  const user = await requireUser();
  const programId = String(form.get("programId") || "") || null;
  if (!canCreateMeeting(user, programId)) throw new Error("Not allowed");
  let data;
  try { data = readDetails(form); } catch (e) { fail(`/meetings/new?p=${programId ?? "GEN"}`, e); }
  const invitees = form.getAll("attendees").map(String);
  const m = await db.$transaction(async (tx) => {
    const ref = programId ? await nextRef(tx, programId, "MTG") : null;
    return tx.meeting.create({
      data: { ...data!, ref, programId, streamId: String(form.get("streamId") || "") || null, createdById: user.id,
        attendees: { create: [...new Set([user.id, ...invitees])].map((userId) => ({ userId })) } },
    });
  });
  await audit("MEETING_CREATED", { userId: user.id, entity: "Meeting", entityId: m.id, detail: { ref: m.ref } });
  await notify(invitees, { title: `Meeting: ${m.title}`, body: `${formatDate(m.start)} ${timeOf(m.start)} · ${recurText(m)}`, url: `/meetings/${m.id}`, kind: "MEETING" }, { except: user.id });
  back(m.id, "?saved=1");
}

export async function updateMeeting(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  await load(user, id);
  let data;
  try { data = readDetails(form); } catch (e) { fail(`/meetings/${id}?edit=1`, e); }
  await db.meeting.update({ where: { id }, data: data! });
  await audit("MEETING_UPDATED", { userId: user.id, entity: "Meeting", entityId: id });
  back(id, "?saved=1");
}

export async function deleteMeeting(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const { m } = await load(user, id);
  await db.meeting.delete({ where: { id } });
  await audit("MEETING_DELETED", { userId: user.id, entity: "Meeting", entityId: id, detail: { ref: m.ref, title: m.title } });
  revalidatePath("/meetings");
  redirect("/meetings");
}

export async function saveNotes(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  await load(user, id);
  await db.meeting.update({ where: { id }, data: { notes: String(form.get("notes") ?? "").slice(0, 20000) } });
  back(id, "?saved=1#notes");
}

/** Attendance: the checked people were present; also adds invitees. */
export async function saveAttendance(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const { m } = await load(user, id);
  const present = new Set(form.getAll("present").map(String));
  const add = form.getAll("add").map(String).filter((x) => x && !m.attendees.some((a) => a.userId === x));
  const remove = new Set(form.getAll("remove").map(String));
  await db.$transaction([
    ...m.attendees.filter((a) => !remove.has(a.userId)).map((a) => db.meetingAttendee.update({ where: { meetingId_userId: { meetingId: id, userId: a.userId } }, data: { present: present.has(a.userId) } })),
    db.meetingAttendee.deleteMany({ where: { meetingId: id, userId: { in: [...remove] } } }),
    db.meetingAttendee.createMany({ data: add.map((userId) => ({ meetingId: id, userId })), skipDuplicates: true }),
  ]);
  if (add.length) await notify(add, { title: `Meeting: ${m.title}`, body: `${formatDate(m.start)} ${timeOf(m.start)} · ${recurText(m)}`, url: `/meetings/${id}`, kind: "MEETING" }, { except: user.id });
  back(id, "?saved=1#attendance");
}

const ActionIn = z.object({ meetingId: z.string(), title: z.string().trim().min(2, "Describe the action.").max(300), ownerId: z.string().optional(), due: isoOrEmpty });

/** Module a meeting action's task goes to, under the program setting (Admin > Settings): the meeting's first module,
 *  the program's fallback module (setting "Always"), or none. */
async function actionModule(programId: string, codes: string[]) {
  const set = await programM6(programId);
  const which = actionModuleCode(set, codes);
  if (which === "FIRST") return db.module.findFirst({ where: { code: codes[0], stream: { programId } }, select: { id: true } });
  if (which === "FALLBACK") {
    const chosen = set.fallbackModule ? await db.module.findFirst({ where: { code: set.fallbackModule, stream: { programId } }, select: { id: true } }) : null;
    return chosen ?? generalModule(programId);
  }
  return null;
}

/** The program's "General (Program Level)" bucket for tasks that belong to no module (created on first use). */
async function generalModule(programId: string) {
  const found = await db.module.findFirst({ where: { code: "GEN", stream: { programId } }, select: { id: true } });
  if (found) return found;
  const stream = await db.stream.findFirst({ where: { programId }, orderBy: { id: "asc" }, select: { id: true } });
  if (!stream) return null;
  return db.module.upsert({ where: { id: `MOD-${programId}-GEN` }, update: {}, create: { id: `MOD-${programId}-GEN`, streamId: stream.id, code: "GEN", name: "General (Program Level)", weightPct: 0 }, select: { id: true } });
}

/** Creates the task for an action (one master task table) and links it to the meeting. */
async function makeTask(a: { id: string; title: string; ownerId: string | null; due: Date | null; done: boolean }, meeting: { id: string; ref: string | null; title: string }, programId: string, moduleId: string) {
  const owner = a.ownerId ? await db.user.findUnique({ where: { id: a.ownerId }, select: { id: true, name: true } }) : null;
  return db.$transaction(async (tx) => {
    const ref = await nextRef(tx, programId, "TSK");
    const last = await tx.task.aggregate({ where: { moduleId }, _max: { sortOrder: true } });
    const task = await tx.task.create({
      data: { id: `T-${ref}`, ref, moduleId, title: a.title, detail: `From meeting ${meeting.ref ?? meeting.title}`,
        ownerId: owner?.id, ownerName: owner?.name, plannedEnd: a.due, status: a.done ? "COMPLETE" : "NOT_STARTED", pctComplete: a.done ? 1 : 0,
        sortOrder: (last._max.sortOrder ?? 0) + 1 },
    });
    await tx.taskLink.create({ data: { taskId: task.id, placeType: "MEETING", placeId: meeting.id } });
    await tx.meetingAction.update({ where: { id: a.id }, data: { taskId: task.id } });
    return task;
  });
}

/**
 * Adds an action (one-line composer: text already split into title, owner and due in the browser).
 * In a program meeting with a module, the action becomes a task on the owner's MyPulse straight away.
 */
export async function addAction(input: { meetingId: string; title: string; ownerId?: string; due?: string }) {
  const user = await requireUser();
  const v = ActionIn.safeParse(input);
  if (!v.success) return { ok: false as const, error: v.error.issues[0]?.message ?? "Check the action." };
  const { m, r } = await load(user, v.data.meetingId);
  if (v.data.ownerId && !(await db.user.count({ where: { id: v.data.ownerId, active: true } }))) return { ok: false as const, error: "Unknown owner." };
  const a = await db.meetingAction.create({ data: { meetingId: m.id, title: v.data.title, ownerId: v.data.ownerId || null, due: v.data.due } });
  let taskRef: string | null = null;
  if (m.programId && r.role && canEdit(r.role, "PLAN")) {
    const mod = await actionModule(m.programId, m.moduleCodes);
    if (mod) { const t = await makeTask(a, m, m.programId, mod.id); taskRef = t.ref; await audit("TASK_CREATED", { userId: user.id, entity: "Task", entityId: t.id, detail: { ref: t.ref, from: m.ref } }); }
  }
  await notify([a.ownerId], { title: `Action for you: ${a.title}`, body: `From ${m.ref ?? m.title}${a.due ? ` · due ${formatDate(a.due)}` : ""}${taskRef ? ` · task ${taskRef}` : ""}`, url: `/meetings/${m.id}#actions`, kind: "ACTION" }, { except: user.id });
  revalidatePath(`/meetings/${m.id}`);
  return { ok: true as const, taskRef };
}

/** Inline reassign or new due date; the linked task follows (owner's MyPulse). */
export async function updateAction(input: { actionId: string; ownerId?: string | null; due?: string | null }) {
  const user = await requireUser();
  const a = await db.meetingAction.findUnique({ where: { id: input.actionId }, include: { meeting: true } });
  if (!a || !meetingRights(user, a.meeting).edit) throw new Error("Not allowed");
  const data: { ownerId?: string | null; due?: Date | null } = {};
  let owner: { id: string; name: string } | null = null;
  if (input.ownerId !== undefined) {
    owner = input.ownerId ? await db.user.findFirst({ where: { id: input.ownerId, active: true }, select: { id: true, name: true } }) : null;
    if (input.ownerId && !owner) throw new Error("Unknown owner");
    data.ownerId = owner?.id ?? null;
  }
  if (input.due !== undefined) {
    if (input.due && !/^\d{4}-\d{2}-\d{2}$/.test(input.due)) throw new Error("Bad date");
    data.due = input.due ? new Date(input.due + "T00:00:00Z") : null;
  }
  await db.meetingAction.update({ where: { id: a.id }, data });
  if (a.taskId) {
    await db.task.update({ where: { id: a.taskId }, data: { ...(input.ownerId !== undefined ? { ownerId: owner?.id ?? null, ownerName: owner?.name ?? null } : {}), ...(input.due !== undefined ? { plannedEnd: data.due } : {}) } });
    await audit("TASK_UPDATED", { userId: user.id, entity: "Task", entityId: a.taskId, detail: { via: "meeting action", ...input } });
  }
  if (owner && owner.id !== a.ownerId) await notify([owner.id], { title: `Action for you: ${a.title}`, body: `Reassigned from ${a.meeting.ref ?? a.meeting.title}`, url: `/meetings/${a.meetingId}#actions`, kind: "ACTION" }, { except: user.id });
  revalidatePath(`/meetings/${a.meetingId}`);
}

/** Ticks an action. When it became a task, completes the task instead (one task table), with the PLAN permission. */
export async function toggleAction(form: FormData) {
  const user = await requireUser();
  const a = await db.meetingAction.findUnique({ where: { id: String(form.get("actionId")) }, include: { meeting: true } });
  if (!a) throw new Error("Action not found");
  const r = meetingRights(user, a.meeting);
  const done = !a.done;
  if (a.taskId) {
    const t = await db.task.findUnique({ where: { id: a.taskId }, include: { module: { include: { stream: true } }, assignees: { select: { userId: true } } } });
    const role = t && roleIn(user, t.module.stream.programId);
    if (!t || !role || !canEditItem(role, "PLAN", isOnTask(t, user.id))) throw new Error("Not allowed");
    const auto = await db.$transaction(async (tx) => {
      await tx.task.update({ where: { id: t.id }, data: done ? { status: "COMPLETE", pctComplete: 1, actualEnd: t.actualEnd ?? new Date(new Date().toISOString().slice(0, 10)) } : { status: "IN_PROGRESS", pctComplete: Math.min(t.pctComplete, 0.9), actualEnd: null } });
      return done && t.status !== "COMPLETE" ? cascadeAutoComplete(tx, [t.id]) : [];
    });
    for (const x of auto) await audit("TASK_AUTO_COMPLETED", { userId: user.id, entity: "Task", entityId: x.taskId, programId: t.module.stream.programId, ref: x.ref, summary: x.summary });
    await audit("TASK_UPDATED", { userId: user.id, entity: "Task", entityId: t.id, detail: { ref: t.ref, via: "meeting action", done } });
  } else if (!(r.edit || a.ownerId === user.id)) throw new Error("Not allowed");
  await db.meetingAction.update({ where: { id: a.id }, data: { done } });
  back(a.meetingId, "#actions");
}

export async function deleteAction(form: FormData) {
  const user = await requireUser();
  const a = await db.meetingAction.findUnique({ where: { id: String(form.get("actionId")) }, include: { meeting: true } });
  if (!a || !meetingRights(user, a.meeting).edit) throw new Error("Not allowed");
  await db.meetingAction.delete({ where: { id: a.id } });
  back(a.meetingId, "#actions");
}

/** Turns an action into a real task in the meeting's program (chosen module), linked back with TaskLink(MEETING). */
export async function actionToTask(form: FormData) {
  const user = await requireUser();
  const a = await db.meetingAction.findUnique({ where: { id: String(form.get("actionId")) }, include: { meeting: true } });
  if (!a || a.taskId) throw new Error("Action not found or already a task");
  const pid = a.meeting.programId;
  if (!pid) throw new Error("General meetings have no program to hold tasks.");
  const role = roleIn(user, pid);
  if (!role || !canEdit(role, "PLAN") || !meetingRights(user, a.meeting).view) throw new Error("Not allowed");
  const mod = await db.module.findFirst({ where: { id: String(form.get("moduleId")), stream: { programId: pid } } });
  if (!mod) fail(`/meetings/${a.meetingId}#actions`, new Error("Pick the module the task belongs to."));
  const t = await makeTask(a, a.meeting, pid, mod!.id);
  await audit("TASK_CREATED", { userId: user.id, entity: "Task", entityId: t.id, detail: { ref: t.ref, from: a.meeting.ref } });
  await notify([a.ownerId], { title: `Task ${t.ref}: ${t.title}`, body: `Assigned to you from ${a.meeting.ref ?? a.meeting.title}`, url: `/tasks/${t.id}`, kind: "ACTION" }, { except: user.id });
  back(a.meetingId, "#actions");
}

/** Emails the calendar invite (.ics text attached inline) to every attendee. */
export async function sendInvite(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const { m } = await load(user, id);
  const users = await db.user.findMany({ where: { id: { in: m.attendees.map((a) => a.userId) } }, select: { id: true, name: true, email: true } });
  const people = users.map((u) => ({ ...u, optional: !!m.attendees.find((a) => a.userId === u.id)?.optional }));
  const ics = toIcs(m, people, (await programM6(m.programId)).timeZone);
  for (const p of people)
    await sendMail({ to: p.email, subject: `${m.ref ? `[${m.ref}] ` : ""}Invitation${p.optional ? " (Optional)" : ""}: ${m.title}`, text: `You are ${p.optional ? "an optional" : "a required"} attendee.\n${m.title}\n${formatDate(m.start)} ${timeOf(m.start)} (${m.durationMin} min) · ${recurText(m)}\n${m.location ?? ""}\n\nCalendar file:\n${ics}` });
  await audit("MEETING_INVITE_SENT", { userId: user.id, entity: "Meeting", entityId: id, detail: { to: people.length } });
  back(id, `?sent=${people.length}`);
}

/** One click switches an invitee between Required and Optional (sent as such in the invite). */
export async function toggleOptional(id: string, userId: string) {
  const user = await requireUser();
  const { m } = await load(user, id);
  const a = m.attendees.find((x) => x.userId === userId);
  if (!a) throw new Error("Not an invitee");
  await db.meetingAttendee.update({ where: { meetingId_userId: { meetingId: id, userId } }, data: { optional: !a.optional } });
  revalidatePath(`/meetings/${id}`);
}
