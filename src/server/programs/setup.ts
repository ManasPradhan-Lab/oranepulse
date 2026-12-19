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
