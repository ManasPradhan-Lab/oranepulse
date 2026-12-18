"use server";
// Admin: users, program memberships, user import, AI Assistant settings. Only Admin (ADMIN area "E") changes them.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { parseCsvRecords } from "@/lib/csv";
import { ALL_ROLES, canEdit, isCustomer, ROLE_LABEL } from "@/lib/permissions";
import { getAiSettings, MODELS, RECORD_TYPES, saveAiSettings, sealKey, type Provider, type RecordType } from "@/server/ask/settings";
import { isTimeZone, saveOrgM6, saveProgramM6, type OrgM6, type ProgramM6 } from "@/server/settings/m6";

async function requireAdmin() {
  const user = await requireUser();
  if (!canEdit(user.orgRole, "ADMIN")) throw new Error("Not allowed");
  return user;
}
const role = z.enum(ALL_ROLES as [Role, ...Role[]]);
const go = (tab: string, q: string) => { revalidatePath("/admin"); redirect(`/admin?tab=${tab}&${q}`); };

const NewUser = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email(), orgRole: role, title: z.string().trim().max(120).optional(), customerId: z.string().optional() });

export async function createUser(form: FormData) {
  const admin = await requireAdmin();
  const v = NewUser.safeParse(Object.fromEntries(form));
  if (!v.success) go("users", "e=" + encodeURIComponent(v.error.issues[0]?.message ?? "Check the form."));
  const d = v.data!;
  if (isCustomer(d.orgRole) && !d.customerId) go("users", "e=" + encodeURIComponent("Customer roles need the customer."));
  if (await db.user.findUnique({ where: { email: d.email } })) go("users", "e=" + encodeURIComponent("That email already has an account."));
  const u = await db.user.create({ data: { name: d.name, email: d.email, orgRole: d.orgRole, title: d.title || null, customerId: isCustomer(d.orgRole) ? d.customerId : null } });
  await audit("USER_CREATED", { userId: admin.id, entity: "User", entityId: u.id, detail: { email: d.email, role: d.orgRole } });
  go("users", `saved=1&u=${u.id}`);
}

export async function updateUser(form: FormData) {
  const admin = await requireAdmin();
  const id = String(form.get("id"));
  const v = z.object({ orgRole: role, title: z.string().trim().max(120).optional(), active: z.literal("on").optional() }).parse(Object.fromEntries(form));
  const u = await db.user.findUnique({ where: { id } });
  if (!u) throw new Error("User not found");
  const active = v.active === "on";
  if (id === admin.id && (!active || v.orgRole !== "ADMIN")) go("users", `u=${id}&e=` + encodeURIComponent("You cannot remove your own Admin access."));
  if (isCustomer(u.orgRole) !== isCustomer(v.orgRole)) go("users", `u=${id}&e=` + encodeURIComponent("An account cannot move between customer and Orane roles."));
  await db.user.update({ where: { id }, data: { orgRole: v.orgRole, title: v.title || null, active, ...(u.active && !active ? { sessionVersion: { increment: 1 } } : {}) } });
  if (u.active && !active) await db.pushToken.deleteMany({ where: { userId: id } });
  await audit("USER_UPDATED", { userId: admin.id, entity: "User", entityId: id, detail: { from: { role: u.orgRole, active: u.active }, to: { role: v.orgRole, active } } });
  go("users", `u=${id}&saved=1`);
}

export async function setMembership(form: FormData) {
  const admin = await requireAdmin();
  const v = z.object({ userId: z.string(), programId: z.string(), role }).parse(Object.fromEntries(form));
  const u = await db.user.findUnique({ where: { id: v.userId } });
  if (!u) throw new Error("User not found");
  if (isCustomer(u.orgRole) !== isCustomer(v.role)) go("users", `u=${u.id}&e=` + encodeURIComponent("Customer accounts only get customer roles, and the other way round."));
  await db.membership.upsert({ where: { userId_programId: { userId: v.userId, programId: v.programId } }, update: { role: v.role }, create: v });
  await audit("MEMBERSHIP_SET", { userId: admin.id, entity: "User", entityId: v.userId, detail: { programId: v.programId, role: v.role } });
  go("users", `u=${v.userId}&saved=1`);
}

export async function removeMembership(form: FormData) {
  const admin = await requireAdmin();
  const userId = String(form.get("userId")), programId = String(form.get("programId"));
  await db.membership.deleteMany({ where: { userId, programId } });
  await audit("MEMBERSHIP_REMOVED", { userId: admin.id, entity: "User", entityId: userId, detail: { programId } });
  go("users", `u=${userId}&saved=1`);
}

/** Template columns: Name, Email, Org Role, Title, Program Code, Program Role, Customer. Roles by code (ENGINEER) or label (Engineer). */
export async function importUsers(form: FormData) {
  const admin = await requireAdmin();
  const f = form.get("file");
  if (!(f instanceof File) || f.size > 2_000_000) go("users", "e=" + encodeURIComponent("Choose a CSV file under 2 MB."));
  const rows = parseCsvRecords(await (f as File).text());
  const programs = await db.program.findMany({ select: { id: true, code: true, customerId: true } });
  const toRole = (s: string) => ALL_ROLES.find((r) => r === s.trim().toUpperCase().replace(/\s+/g, "_") || ROLE_LABEL[r].toLowerCase() === s.trim().toLowerCase());
  let created = 0, updated = 0; const errors: string[] = [];
  for (const [i, r] of rows.entries()) {
    const email = (r["email"] ?? "").toLowerCase(); const orgRole = toRole(r["org role"] ?? "");
    if (!z.string().email().safeParse(email).success || !r["name"] || !orgRole) { errors.push(`Row ${i + 2}: name, email and org role are needed`); continue; }
    const p = programs.find((x) => x.code.toLowerCase() === (r["program code"] ?? "").toLowerCase());
    const pRole = toRole(r["program role"] ?? "") ?? orgRole;
    if (isCustomer(orgRole) !== isCustomer(pRole)) { errors.push(`Row ${i + 2}: customer and Orane roles mixed`); continue; }
    if (isCustomer(orgRole) && !p?.customerId) { errors.push(`Row ${i + 2}: customer users need a customer program code`); continue; }
    const existing = await db.user.findUnique({ where: { email } });
    if (existing && isCustomer(existing.orgRole) !== isCustomer(orgRole)) { errors.push(`Row ${i + 2}: ${email} is on the other side`); continue; }
    const u = existing
      ? await db.user.update({ where: { id: existing.id }, data: { name: r["name"], title: r["title"] || existing.title } })
      : await db.user.create({ data: { email, name: r["name"], orgRole, title: r["title"] || null, customerId: isCustomer(orgRole) ? p!.customerId : null } });
    if (existing) updated++; else created++;
    if (p) await db.membership.upsert({ where: { userId_programId: { userId: u.id, programId: p.id } }, update: { role: pRole }, create: { userId: u.id, programId: p.id, role: pRole } });
  }
  await audit("USERS_IMPORTED", { userId: admin.id, entity: "User", detail: { created, updated, errors: errors.length } });
  go("users", `imported=${created + updated}${errors.length ? "&e=" + encodeURIComponent(errors.slice(0, 5).join("; ")) : ""}`);
}

export async function saveAi(form: FormData) {
  const admin = await requireAdmin();
  const s = await getAiSettings();
  const provider = (form.get("provider") === "claude" ? "claude" : "gemini") as Provider;
  const model = String(form.get("model") || "");
  const next = {
    ...s, provider,
    model: MODELS[provider].includes(model) ? model : MODELS[provider][0],
    maxPerDay: Math.min(1000, Math.max(1, Number(form.get("maxPerDay")) || s.maxPerDay)),
    recordsPerAnswer: Math.min(30, Math.max(3, Number(form.get("recordsPerAnswer")) || s.recordsPerAnswer)),
    customersCanAsk: form.get("customersCanAsk") === "on",
    types: form.getAll("types").map(String).filter((t): t is RecordType => (RECORD_TYPES as readonly string[]).includes(t)),
  };
  const key = String(form.get("apiKey") || "").trim();
  if (key) next.keys = { ...s.keys, [provider]: sealKey(key) };
  if (form.get("clearKey") === "on") { const k = { ...s.keys }; delete k[provider]; next.keys = k; }
  await saveAiSettings(next, admin.id);
  await audit("AI_SETTINGS_SAVED", { userId: admin.id, entity: "AppSetting", entityId: "ai", detail: { provider, model: next.model, keySet: !!key, keyCleared: form.get("clearKey") === "on" } });
  go("ai", "saved=1");
}

// ---------------------------------------------------------------- M6 settings (Admin > Settings)
export async function saveOrgSettings(form: FormData) {
  const admin = await requireAdmin();
  const tz = String(form.get("generalTimeZone") ?? "");
  const v: OrgM6 = { vaultUnlock: form.get("vaultUnlock") === "PASSPHRASE_AND_CODE" ? "PASSPHRASE_AND_CODE" : "PASSPHRASE", generalTimeZone: isTimeZone(tz) ? tz : "" };
  await saveOrgM6(v, admin.id);
  await audit("SETTINGS_SAVED", { userId: admin.id, entity: "AppSetting", entityId: "org:m6", detail: v });
  go("settings", "saved=1");
}

export async function saveProgramSettings(form: FormData) {
  const admin = await requireAdmin();
  const programId = String(form.get("programId"));
  if (!(await db.program.count({ where: { id: programId } }))) throw new Error("Program not found");
  const tz = String(form.get("timeZone") ?? "");
  const mode = String(form.get("actionTasks"));
  const fb = String(form.get("fallbackModuleId") || "") || null;
  const okModule = fb ? await db.module.count({ where: { id: fb, stream: { programId } } }) : 0;
  const v: ProgramM6 = { timeZone: isTimeZone(tz) ? tz : "", actionTasks: mode === "WHEN_MODULE" || mode === "NEVER" ? mode : "ALWAYS", fallbackModuleId: okModule ? fb : null };
  await saveProgramM6(programId, v, admin.id);
  await audit("SETTINGS_SAVED", { userId: admin.id, entity: "AppSetting", entityId: `program:${programId}:m6`, detail: v });
  go("settings", "saved=1");
}
