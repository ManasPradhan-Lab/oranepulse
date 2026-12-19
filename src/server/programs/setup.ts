"use server";
// Program setup (/programs/X/setup, tabs or wizard): streams, modules, milestones, team and roles.
// Everything here also arrives through Import Plan; the wizard is for programs built by hand or topped up after import.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ALL_ROLES, canGrant, canManageProgram, isCustomer, roleIn, ROLE_LABEL } from "@/lib/permissions";
import { milestoneRef } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { streamKey } from "@/lib/setup";

async function managed(form: FormData) {
  const code = String(form.get("program") ?? "");
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) throw new Error("Program not found");
  const role = roleIn(user, program.id);
  if (!role || !canManageProgram(role)) throw new Error("Only the Program Manager, Portfolio Manager or Admin can set up a program.");
  const mode = form.get("mode") === "wizard" ? "wizard" : form.get("mode") === "tabs" ? "tabs" : "";
  const back = (step: string, q = ""): never => {
    revalidatePath(`/programs/${code}`);
    redirect(`/programs/${encodeURIComponent(code)}/setup?step=${step}${mode ? `&mode=${mode}` : ""}${q ? `&${q}` : ""}`);
  };
  const fail = (step: string, e: string): never => back(step, `e=${encodeURIComponent(e)}`);
  return { user, program, role, back, fail };
}
const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function addStream(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const name = txt(form, "name");
  if (name.length < 2 || name.length > 80) fail("master", "Stream name: 2 to 80 characters.");
  const id = `${program.id}.ST-${streamKey(name)}`;
  if (await db.stream.findFirst({ where: { programId: program.id, OR: [{ id }, { name: { equals: name, mode: "insensitive" } }] } })) fail("master", `Stream "${name}" already exists.`);
  await db.stream.create({ data: { id, programId: program.id, name } });
  await audit("STREAM_ADDED", { userId: user.id, entity: "Stream", entityId: id, programId: program.id, ref: name, summary: `added stream ${name}` });
  back("master");
}

export async function addModule(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const streamId = txt(form, "streamId"), name = txt(form, "name");
  const code = txt(form, "code").toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(code)) fail("master", "Module code: 1 to 12 letters, digits or dashes, e.g. MM or EWM.");
  if (name.length < 2) fail("master", "Enter the module name.");
  const stream = await db.stream.findFirst({ where: { id: streamId, programId: program.id } });
  if (!stream) fail("master", "Choose a stream.");
  if (await db.module.findFirst({ where: { code, stream: { programId: program.id } } })) fail("master", `Module ${code} already exists in this program.`);
  const lead = txt(form, "leadId") || null;
  const id = `${program.id}.MOD-${code}`;
  await db.module.create({ data: { id, streamId, code, name, leadId: lead } });
  await audit("MODULE_ADDED", { userId: user.id, entity: "Module", entityId: id, programId: program.id, ref: code, summary: `added module ${code} ${name} to ${stream!.name}` });
  back("master");
}

/** Removes an empty module or stream only; anything with tasks, FRDs or tickets stays. */
export async function removeStructure(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const kind = txt(form, "kind"), id = txt(form, "id");
  if (kind === "module") {
    const m = await db.module.findFirst({ where: { id, stream: { programId: program.id } }, include: { _count: { select: { tasks: true, frds: true, tickets: true, scopeItems: true } } } });
    if (!m) fail("master", "Module not found.");
    const c = m!._count;
    if (c.tasks + c.frds + c.tickets + c.scopeItems > 0) fail("master", `${m!.code} has tasks or records, so it can't be removed.`);
    await db.module.delete({ where: { id } });
    await audit("MODULE_REMOVED", { userId: user.id, entity: "Module", entityId: id, programId: program.id, ref: m!.code, summary: `removed empty module ${m!.code} ${m!.name}` });
  } else {
    const s = await db.stream.findFirst({ where: { id, programId: program.id }, include: { _count: { select: { modules: true, milestones: true, deliverables: true } } } });
    if (!s) fail("master", "Stream not found.");
    const c = s!._count;
    if (c.modules + c.milestones + c.deliverables > 0) fail("master", `${s!.name} still has modules or milestones, so it can't be removed.`);
    await db.stream.delete({ where: { id } });
    await audit("STREAM_REMOVED", { userId: user.id, entity: "Stream", entityId: id, programId: program.id, ref: s!.name, summary: `removed empty stream ${s!.name}` });
  }
  back("master");
}

export async function addMilestone(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const code = txt(form, "code").toUpperCase(), name = txt(form, "name"), dueRaw = txt(form, "due");
  const streamId = txt(form, "streamId") || null;
  if (!/^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(code)) fail("financial", "Milestone code: up to 10 letters or digits, e.g. M1.");
  if (name.length < 2) fail("financial", "Enter the milestone name.");
  const due = dueRaw ? parseDateInput(dueRaw) : null;
  if (dueRaw && !due) fail("financial", "Due date not understood. Try DDMM, e.g. 3103.");
  let key: string | null = null;
  if (streamId) {
    const s = await db.stream.findFirst({ where: { id: streamId, programId: program.id } });
    if (!s) fail("financial", "Choose a stream.");
    key = s!.id.split(".ST-")[1] ?? streamKey(s!.name);
  }
  const id = `${program.id}.MS-${key ?? "ALL"}-${code}`;
  if (await db.milestone.findFirst({ where: { programId: program.id, code, streamId } })) fail("financial", `Milestone ${code} already exists${key ? ` in this stream` : ""}.`);
  const valueRaw = txt(form, "value");
  const value = valueRaw ? Number(valueRaw.replace(/,/g, "")) : null;
  if (value != null && (!Number.isFinite(value) || value < 0)) fail("financial", "Value must be a positive number.");
  const ref = milestoneRef(program.number, key, code);
  await db.milestone.create({ data: { id, ref, programId: program.id, streamId, code, name, due, value } });
  await audit("MILESTONE_ADDED", { userId: user.id, entity: "Milestone", entityId: id, programId: program.id, ref, summary: `added milestone ${ref} ${name}` });
  back("financial");
}

export async function removeMilestone(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const id = txt(form, "id");
  const m = await db.milestone.findFirst({ where: { id, programId: program.id }, include: { _count: { select: { tasks: true, gaps: true, deliverables: true } } } });
  if (!m) fail("financial", "Milestone not found.");
  if (m!._count.tasks + m!._count.gaps + m!._count.deliverables > 0) fail("financial", `${m!.code} has tasks or deliverables, so it can't be removed.`);
  await db.milestone.delete({ where: { id } });
  await audit("MILESTONE_REMOVED", { userId: user.id, entity: "Milestone", entityId: id, programId: program.id, ref: m!.ref ?? m!.code, summary: `removed empty milestone ${m!.ref ?? m!.code}` });
  back("financial");
}

const roleZ = z.enum(ALL_ROLES as [Role, ...Role[]]);

export async function addMember(form: FormData) {
  const { user, program, role, back, fail } = await managed(form);
  const email = txt(form, "email").toLowerCase();
  const wanted = roleZ.safeParse(txt(form, "role"));
  if (!wanted.success) fail("team", "Choose a role.");
  const target = await db.user.findUnique({ where: { email } });
  if (!target) fail("team", `No account for ${email}. Admin can add it, or the person can use Request Access.`);
  const side = isCustomer(target!.orgRole) ? "CUSTOMER" : target!.orgRole === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  if (!canGrant(granter, wanted.data!, side)) fail("team", `You can't give ${ROLE_LABEL[wanted.data!]} to ${target!.name}${side === "CUSTOMER" ? " (customer accounts get customer roles only)" : ""}.`);
  await db.membership.upsert({ where: { userId_programId: { userId: target!.id, programId: program.id } }, update: { role: wanted.data! }, create: { userId: target!.id, programId: program.id, role: wanted.data! } });
  await audit("MEMBERSHIP_SET", { userId: user.id, entity: "User", entityId: target!.id, programId: program.id, ref: target!.name, summary: `added ${target!.name} as ${ROLE_LABEL[wanted.data!]}` });
  back("team");
}

export async function removeMember(form: FormData) {
  const { user, program, role, back, fail } = await managed(form);
  const userId = txt(form, "userId");
  const m = await db.membership.findUnique({ where: { userId_programId: { userId, programId: program.id } }, include: { user: true } });
  if (!m) fail("team", "Not a member.");
  if (userId === user.id) fail("team", "You can't remove yourself.");
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  const side = isCustomer(m!.role) ? "CUSTOMER" : m!.role === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
  if (!canGrant(granter, m!.role, side)) fail("team", `Only a Portfolio Manager or Admin can remove a ${ROLE_LABEL[m!.role]}.`);
  await db.membership.delete({ where: { id: m!.id } });
  await audit("MEMBERSHIP_REMOVED", { userId: user.id, entity: "User", entityId: userId, programId: program.id, ref: m!.user.name, summary: `removed ${m!.user.name} (${ROLE_LABEL[m!.role]}) from the program` });
  back("team");
}

/** Roles tab: change a member's role. Needs the right to take the old role away and to give the new one. */
export async function setMemberRole(form: FormData) {
  const { user, program, role, back, fail } = await managed(form);
  const userId = txt(form, "userId");
  const wanted = roleZ.safeParse(txt(form, "role"));
  if (!wanted.success) fail("roles", "Choose a role.");
  const m = await db.membership.findUnique({ where: { userId_programId: { userId, programId: program.id } }, include: { user: true } });
  if (!m) fail("roles", "Not a member of this program. Add the person under Team first.");
  if (m!.role === wanted.data) back("roles");
  if (userId === user.id) fail("roles", "You can't change your own role.");
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  const side = isCustomer(m!.user.orgRole) ? "CUSTOMER" : m!.user.orgRole === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
  if (!canGrant(granter, m!.role, side) || !canGrant(granter, wanted.data!, side))
    fail("roles", `You can't change ${m!.user.name} from ${ROLE_LABEL[m!.role]} to ${ROLE_LABEL[wanted.data!]}${side === "CUSTOMER" ? " (customer accounts get customer roles only)" : ""}.`);
  await db.membership.update({ where: { id: m!.id }, data: { role: wanted.data! } });
  await audit("MEMBERSHIP_UPDATED", { userId: user.id, entity: "User", entityId: userId, programId: program.id, ref: m!.user.name, summary: `changed ${m!.user.name}'s role ${ROLE_LABEL[m!.role]} → ${ROLE_LABEL[wanted.data!]}` });
  back("roles");
}

/** Roles tab: the Module Lead of each module (any program member; empty clears it). */
export async function setModuleLeads(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const mods = await db.module.findMany({ where: { stream: { programId: program.id } } });
  const members = new Map((await db.membership.findMany({ where: { programId: program.id }, include: { user: { select: { name: true } } } })).map((m) => [m.userId, m.user.name]));
  const changes: { id: string; code: string; leadId: string | null; text: string }[] = [];
  for (const m of mods) {
    const raw = form.get(`lead:${m.id}`);
    if (raw == null) continue;
    const leadId = String(raw) || null;
    if (leadId && !members.has(leadId)) fail("roles", `${m.code}: the lead must be a member of the program.`);
    if (leadId !== m.leadId) changes.push({ id: m.id, code: m.code, leadId, text: `${m.code} lead ${m.leadId ? members.get(m.leadId) ?? "someone" : "none"} → ${leadId ? members.get(leadId) : "none"}` });
  }
  await db.$transaction(changes.map((c) => db.module.update({ where: { id: c.id }, data: { leadId: c.leadId } })));
  for (const c of changes) await audit("MODULE_UPDATED", { userId: user.id, entity: "Module", entityId: c.id, programId: program.id, ref: c.code, summary: `changed module lead: ${c.text}` });
  back("roles", `saved=${changes.length}`);
}
