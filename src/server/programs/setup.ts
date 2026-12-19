"use server";
// Program setup (/programs/X/setup, tabs or wizard): team and roles.
// Everything here also arrives through Import Plan; the wizard is for programs built by hand or topped up after import.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ALL_ROLES, canGrant, canManageProgram, isCustomer, roleIn, ROLE_LABEL } from "@/lib/permissions";
import { allocationError, isOrgOverhead } from "@/lib/people";
import { getOptions } from "@/server/masters/options";
import { checkUpload, ensureFolder, saveDocument } from "@/server/delivery/docstore";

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

// Streams, modules and milestones are saved from the setup grids (src/server/programs/setupGrid.ts).

const roleZ = z.enum(ALL_ROLES as [Role, ...Role[]]);

const EmailZ = z.string().trim().toLowerCase().email();
const PhoneZ = z.string().trim().max(30).regex(/^\+?[0-9 ()\-./]{6,30}$/);

export type TeamRow = { userId?: string; key?: string; name?: string; email?: string; phone?: string; role?: string; pct?: string; projectRole?: string };
export type TeamSaveResult = { ok: boolean; message: string; errors: string[]; done: number[] };

/** Team grid (Manas, 19 Dec): one row per person. Existing members change role, allocation or a blank phone. A new row
 *  picks someone from the master by name (email fills in), or gives a new name and email: that adds a Resource to the
 *  master and a Pulse account (no password: they set one with Forgot Password), then puts them in the program.
 *  Allocation never takes anyone over 100%. Rows are saved one by one; a refused row stays with its reason. */
export async function saveTeam(code: string, rows: TeamRow[]): Promise<TeamSaveResult> {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) return { ok: false, message: "Program not found.", errors: [], done: [] };
  const role = roleIn(user, program.id);
  if (!role || !canManageProgram(role)) return { ok: false, message: "Only the Program Manager, Portfolio Manager or Admin can set up a program.", errors: [], done: [] };
  if (program.closedAt) return { ok: false, message: "This program is closed. Its team can't be changed or allocated.", errors: [], done: [] };
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  const errors: string[] = [];
  const done: number[] = [];
  let added = 0, created = 0, changed = 0;
  const list = z.array(z.object({ userId: z.string().optional(), key: z.string().optional(), name: z.string().max(120).optional(), email: z.string().max(200).optional(), phone: z.string().max(40).optional(), role: z.string().optional(), pct: z.string().max(10).optional(), projectRole: z.string().max(120).optional() })).max(300).parse(rows);
  const projectRoles = await getOptions("projectRole");
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r.projectRole?.trim() && !projectRoles.includes(r.projectRole.trim())) {
      const cur = r.userId ? await db.allocation.findFirst({ where: { programId: program.id, resource: { userId: r.userId } }, select: { projectRole: true } }) : null;
      if (cur?.projectRole !== r.projectRole.trim()) { errors.push(`Row ${i + 1}${r.name?.trim() ? ` (${r.name.trim()})` : ""}: pick a Project Role from the list.`); continue; }
    }
    const label = `Row ${i + 1}${r.name?.trim() ? ` (${r.name.trim()})` : ""}`;
    try {
      const out = r.userId ? await updateOne(program.id, user.id, granter, r) : await addOne(program.id, user.id, granter, r);
      if (out === "same") { done.push(i); continue; }
      if (typeof out === "string") { errors.push(`${label}: ${out}`); continue; }
      done.push(i);
      if (out.added) added++; else changed++;
      if (out.created) created++;
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message.split("\n").pop() : "could not be saved"}`);
    }
  }
  revalidatePath(`/programs/${code}`);
  const parts = [added && `${added} added to the program`, created && `${created} new to the Resources master`, changed && `${changed} updated`].filter(Boolean);
  return { ok: !errors.length || parts.length > 0, message: parts.length ? `Saved: ${parts.join(", ")}.` : errors.length ? "Nothing saved. Fix the rows below." : "No changes.", errors, done };
}

type Done = { added: boolean; created: boolean } | "same" | string;

async function updateOne(programId: string, byId: string, granter: Role, r: TeamRow): Promise<Done> {
  const m = await db.membership.findUnique({ where: { userId_programId: { userId: r.userId!, programId } }, include: { user: { include: { resource: { include: { allocations: true } } } } } });
  if (!m) return "no longer in the program.";
  const res = m.user.resource;
  const wanted = r.role ? roleZ.safeParse(r.role) : null;
  if (wanted && !wanted.success) return "choose a role.";
  const newRole = wanted?.data ?? m.role;
  const cur = res?.allocations.find((a) => a.programId === programId);
  const pct = r.pct?.trim() ? Number(r.pct) : cur?.pct ?? null;
  const phoneIn = r.phone?.trim() ?? "";
  const phone = phoneIn && !res?.phone ? PhoneZ.safeParse(phoneIn) : null;
  if (phone && !phone.success) return "phone: use digits, spaces, + and - only (6 to 30 characters).";
  const roleChange = newRole !== m.role;
  const pctChange = pct != null && pct !== (cur?.pct ?? null);
  const newPR = r.projectRole == null ? undefined : r.projectRole.trim() || null;
  const prChange = newPR !== undefined && newPR !== (cur?.projectRole ?? null);
  if (!roleChange && !pctChange && !phone && !prChange) return "same";
  if (prChange && !res) return "has no Resources record, so no Project Role. Add them in People › Resources first.";
  if (roleChange) {
    if (m.userId === byId) return "you can't change your own role.";
    const side = isCustomer(m.user.orgRole) ? "CUSTOMER" : m.user.orgRole === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
    if (!canGrant(granter, m.role, side) || !canGrant(granter, newRole, side)) return `you can't change ${ROLE_LABEL[m.role]} to ${ROLE_LABEL[newRole]}${side === "CUSTOMER" ? " (customer accounts get customer roles only)" : ""}.`;
  }
  if (pctChange && !res) return "has no Resources record, so no allocation. Add them in People › Resources first.";
  if (pctChange) { const err = allocationError(res!.allocations, programId, pct!, isOrgOverhead(res!)); if (err) return err; }
  await db.$transaction(async (tx) => {
    if (roleChange) await tx.membership.update({ where: { id: m.id }, data: { role: newRole } });
    if (pctChange || prChange) {
      const data = { ...(pctChange ? { pct: pct! } : {}), ...(prChange ? { projectRole: newPR } : {}) };
      await tx.allocation.upsert({ where: { resourceId_programId: { resourceId: res!.id, programId } }, update: data, create: { resourceId: res!.id, programId, pct: pct ?? 0, projectRole: newPR ?? null } });
    }
    if (phone?.success && res) await tx.resource.update({ where: { id: res.id }, data: { phone: phone.data } });
  });
  const what = [roleChange && `role ${ROLE_LABEL[m.role]} → ${ROLE_LABEL[newRole]}`, pctChange && `allocation ${cur?.pct ?? 0}% → ${pct}%`, prChange && `Project Role ${cur?.projectRole ?? "none"} → ${newPR ?? "none"}`, phone && "phone added"].filter(Boolean).join(", ");
  await audit("MEMBERSHIP_UPDATED", { userId: byId, entity: "User", entityId: m.userId, programId, ref: m.user.name, summary: `changed ${m.user.name}: ${what}` });
  return { added: false, created: false };
}

async function addOne(programId: string, byId: string, granter: Role, r: TeamRow): Promise<Done> {
  const name = (r.name ?? "").trim().replace(/\s+/g, " ");
  const em = EmailZ.safeParse(r.email ?? "");
  if (!em.success) return r.email?.trim() ? "enter a valid email address, like name@company.com." : "email is needed.";
  const email = em.data;
  const ph = r.phone?.trim() ? PhoneZ.safeParse(r.phone) : null;
  if (ph && !ph.success) return "phone: use digits, spaces, + and - only (6 to 30 characters), or leave it empty.";
  const phone = ph?.data ?? null;
  const pct = r.pct?.trim() ? Number(r.pct) : 100;
  const wanted = roleZ.safeParse(r.role ?? "");
  if (!wanted.success) return "choose a role.";

  // Who is it? The picked person first, else whoever already holds this email (resource or account).
  const key = r.key ?? "";
  let res = key.startsWith("r:") ? await db.resource.findUnique({ where: { id: key.slice(2) } }) : null;
  let target = key.startsWith("u:") ? await db.user.findUnique({ where: { id: key.slice(2) } }) : null;
  if (!res && !target) res = await db.resource.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (!target && res?.userId) target = await db.user.findUnique({ where: { id: res.userId } });
  if (!target) target = await db.user.findUnique({ where: { email } });
  if (!res && target) res = await db.resource.findUnique({ where: { userId: target.id } });
  if (!res && !target && name.length < 2) return "type the person's name.";
  if (target && !target.active) return `${target.name}'s account is switched off. Admin can switch it back on.`;
  if (target && (await db.membership.findUnique({ where: { userId_programId: { userId: target.id, programId } } }))) return `${target.name} is already in the team. Change their row above.`;

  const sideRole = target ? target.orgRole : wanted.data;
  const side = isCustomer(sideRole) ? "CUSTOMER" : sideRole === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
  const who = target?.name ?? res?.name ?? name;
  if (!canGrant(granter, wanted.data, side)) return `you can't give ${ROLE_LABEL[wanted.data]} to ${who}${side === "CUSTOMER" ? " (customer accounts get customer roles only)" : ""}.`;
  const allocErr = allocationError(res ? await db.allocation.findMany({ where: { resourceId: res.id } }) : [], programId, pct, res ? isOrgOverhead(res) : false);
  if (allocErr) return allocErr;

  const out = await db.$transaction(async (tx) => {
    let u = target;
    let created = false;
    if (!u) {
      if (await tx.user.findUnique({ where: { email } })) throw new Error(`${email} already has a Pulse account.`);
      u = await tx.user.create({ data: { active: true, name: res?.name ?? name, email, orgRole: wanted.data, title: res?.designation ?? null } });
      created = true;
    }
    let rr = res;
    let addedRes = false;
    if (!rr) {
      const id = `RES-${u.name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`;
      rr = await tx.resource.create({ data: { id, name: u.name, email: u.email, phone, designation: u.title, userId: u.id } });
      addedRes = true;
    } else {
      // Existing master record: link the account and fill only blank email/phone (Admin edits them in Contacts).
      const fill: { userId?: string; email?: string; phone?: string } = {};
      if (!rr.userId && !(await tx.resource.findUnique({ where: { userId: u.id } }))) fill.userId = u.id;
      if (!rr.email) fill.email = email;
      if (!rr.phone && phone) fill.phone = phone;
      if (Object.keys(fill).length) rr = await tx.resource.update({ where: { id: rr.id }, data: fill });
    }
    await tx.membership.create({ data: { userId: u.id, programId, role: wanted.data } });
    const projectRole = r.projectRole?.trim() || null;
    await tx.allocation.upsert({ where: { resourceId_programId: { resourceId: rr.id, programId } }, update: { pct, ...(projectRole ? { projectRole } : {}) }, create: { resourceId: rr.id, programId, pct, projectRole } });
    return { u, rr, created, addedRes };
  });
  if (out.created) await audit("USER_CREATED", { userId: byId, entity: "User", entityId: out.u.id, programId, ref: out.u.name, detail: { email, role: wanted.data, from: "program setup" }, summary: `created a Pulse account for ${out.u.name} (${email})` });
  if (out.addedRes) await audit("RESOURCE_CREATED", { userId: byId, entity: "Resource", entityId: out.rr.id, programId, ref: out.rr.name, summary: `added ${out.rr.name} to the Resources master` });
  await audit("MEMBERSHIP_SET", { userId: byId, entity: "User", entityId: out.u.id, programId, ref: out.u.name, summary: `added ${out.u.name} as ${ROLE_LABEL[wanted.data]}${r.projectRole?.trim() ? ` (Project Role ${r.projectRole.trim()})` : ""}, ${pct}% allocated` });
  return { added: true, created: out.addedRes };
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

/** Documents tab: upload the contract, SOW or plan straight into the program's vault (Setup folder). */
export async function uploadSetupDocument(form: FormData) {
  const { user, program, back, fail } = await managed(form);
  const file = form.get("file");
  const err = checkUpload(file);
  if (err) fail("documents", err);
  const vault = txt(form, "vault") === "FINANCIAL" ? "FINANCIAL" : "PROJECT";
  const kind = ["CONTRACT", "SOLUTION", "SIGNOFF", "TRAINING", "MINUTES", "OTHER"].includes(txt(form, "kind")) ? txt(form, "kind") : "OTHER";
  const folderId = await ensureFolder(program.id, vault, ["Program Setup"]);
  const r = await saveDocument({ programId: program.id, userId: user.id, file: file as File, vault, folderId, title: txt(form, "title") || null, kind });
  await audit("DOCUMENT_UPLOADED", { userId: user.id, entity: "Document", entityId: r.documentId, programId: program.id, detail: { version: r.version, vault, from: "setup" } });
  back("documents", "uploaded=1");
}
