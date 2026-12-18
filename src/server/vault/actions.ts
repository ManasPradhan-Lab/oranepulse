"use server";
// Credential Vault actions. Personal entries arrive already encrypted by the browser (AES-256-GCM, key from the
// person's passphrase via PBKDF2); the server stores ciphertext only. Service account secrets are sealed on the
// server (src/lib/secrets.ts) and revealed only with an allowed role plus an emailed one-time code. All audited.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { issueOtp, verifyOtp } from "@/lib/otp";
import { sendMail } from "@/lib/mail";
import { seal, unseal } from "@/lib/secrets";
import { ALL_ROLES } from "@/lib/permissions";
import { canManageAccounts, canRevealAccount, changeDue, hasVault, parseRegisterCsv, REGISTER_STATUSES, registerScope } from "./rules";

const b64 = z.string().regex(/^[A-Za-z0-9+/=]+$/).max(20000);

async function vaultUser() {
  const user = await requireUser();
  if (!hasVault(user)) throw new Error("Customer users have no vault.");
  return user;
}

// ---------------------------------------------------------------- personal vault (E2E)
export async function setupVault(input: { salt: string; iterations: number; check: string; checkIv: string; reset?: boolean }) {
  const user = await vaultUser();
  const v = z.object({ salt: b64, iterations: z.number().int().min(100000).max(5000000), check: b64, checkIv: b64, reset: z.boolean().optional() }).parse(input);
  const existing = await db.vaultKey.findUnique({ where: { userId: user.id } });
  if (existing && !v.reset) throw new Error("Vault already set up.");
  await db.$transaction([
    ...(existing ? [db.vaultEntry.deleteMany({ where: { userId: user.id } }), db.vaultKey.delete({ where: { userId: user.id } })] : []),
    db.vaultKey.create({ data: { userId: user.id, salt: v.salt, iterations: v.iterations, check: v.check, checkIv: v.checkIv } }),
  ]);
  await audit(existing ? "VAULT_RESET" : "VAULT_CREATED", { userId: user.id, entity: "Vault", entityId: user.id });
  revalidatePath("/vault");
}

const Entry = z.object({ id: z.string().optional(), system: z.string().trim().min(1).max(120), host: z.string().trim().max(300).optional(), folder: z.string().trim().max(60).optional(), cipher: b64, iv: b64, secretChanged: z.boolean() });

export async function saveVaultEntry(input: z.input<typeof Entry>) {
  const user = await vaultUser();
  const v = Entry.parse(input);
  const data = { system: v.system, host: v.host || null, folder: v.folder || null, cipher: v.cipher, iv: v.iv, ...(v.secretChanged ? { changedAt: new Date() } : {}) };
  let id = v.id;
  if (id) {
    const n = await db.vaultEntry.updateMany({ where: { id, userId: user.id }, data });
    if (n.count !== 1) throw new Error("Entry not found");
  } else id = (await db.vaultEntry.create({ data: { ...data, userId: user.id } })).id;
  await audit(v.id ? "VAULT_ENTRY_CHANGED" : "VAULT_ENTRY_ADDED", { userId: user.id, entity: "VaultEntry", entityId: id, detail: { system: v.system } });
  revalidatePath("/vault");
  const e = await db.vaultEntry.findUniqueOrThrow({ where: { id } });
  return { id: e.id, system: e.system, host: e.host, folder: e.folder, cipher: e.cipher, iv: e.iv, changedAt: e.changedAt.toISOString(), changeDue: changeDue(e.changedAt) };
}

export async function deleteVaultEntry(id: string) {
  const user = await vaultUser();
  const n = await db.vaultEntry.deleteMany({ where: { id, userId: user.id } });
  if (n.count) await audit("VAULT_ENTRY_DELETED", { userId: user.id, entity: "VaultEntry", entityId: id });
  revalidatePath("/vault");
}

/** The browser reports unlock / reveal / copy / failed unlock so the audit is complete (it never sends the secret). */
export async function logVaultEvent(event: "UNLOCK" | "UNLOCK_FAILED" | "REVEAL" | "COPY" | "LOCK", entryId?: string) {
  const user = await vaultUser();
  if (!["UNLOCK", "UNLOCK_FAILED", "REVEAL", "COPY", "LOCK"].includes(event)) return;
  if (entryId && !(await db.vaultEntry.count({ where: { id: entryId, userId: user.id } }))) return;
  await audit(`VAULT_${event}`, { userId: user.id, entity: entryId ? "VaultEntry" : "Vault", entityId: entryId ?? user.id });
}

// ---------------------------------------------------------------- shared service accounts
const Account = z.object({
  id: z.string().optional(), programId: z.string().optional(), system: z.string().trim().min(1).max(120), loginId: z.string().trim().min(1).max(120),
  host: z.string().trim().max(300).optional(), password: z.string().max(500).optional(), rotateBy: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(),
  notes: z.string().max(1000).optional(),
});

export async function saveServiceAccount(form: FormData) {
  const user = await vaultUser();
  const v = Account.parse(Object.fromEntries(form));
  const programId = v.programId || null;
  if (!canManageAccounts(user, programId)) throw new Error("Not allowed");
  const revealRoles = form.getAll("revealRoles").map(String).filter((r) => (ALL_ROLES as string[]).includes(r) && !r.startsWith("CUST_"));
  const base = { programId, system: v.system, loginId: v.loginId, host: v.host || null, revealRoles, rotateBy: v.rotateBy ? new Date(v.rotateBy + "T00:00:00Z") : null, notes: v.notes || null };
  const secret = v.password ? { ...seal(v.password), changedAt: new Date() } : null;
  if (v.id) {
    const a = await db.serviceAccount.findUnique({ where: { id: v.id } });
    if (!a || !canManageAccounts(user, a.programId)) throw new Error("Not allowed");
    await db.serviceAccount.update({ where: { id: v.id }, data: { ...base, ...(secret ?? {}) } });
  } else {
    if (!secret) redirect("/vault?tab=service&e=" + encodeURIComponent("Enter the password."));
    await db.serviceAccount.create({ data: { ...base, ...secret!, ownerId: user.id } });
  }
  await audit(v.id ? "SVC_ACCOUNT_CHANGED" : "SVC_ACCOUNT_ADDED", { userId: user.id, entity: "ServiceAccount", entityId: v.id, detail: { system: v.system, loginId: v.loginId, rotated: !!secret } });
  revalidatePath("/vault");
  redirect("/vault?tab=service&saved=1");
}

export async function deleteServiceAccount(form: FormData) {
  const user = await vaultUser();
  const a = await db.serviceAccount.findUnique({ where: { id: String(form.get("id")) } });
  if (!a || !canManageAccounts(user, a.programId)) throw new Error("Not allowed");
  await db.serviceAccount.delete({ where: { id: a.id } });
  await audit("SVC_ACCOUNT_DELETED", { userId: user.id, entity: "ServiceAccount", entityId: a.id, detail: { system: a.system, loginId: a.loginId } });
  revalidatePath("/vault");
}

/** Step 1 of a reveal: emails a one-time code. */
export async function requestRevealCode(accountId: string) {
  const user = await vaultUser();
  const a = await db.serviceAccount.findUnique({ where: { id: accountId } });
  if (!a || !canRevealAccount(user, a)) throw new Error("Not allowed");
  const code = await issueOtp(user.id, "VAULT");
  await sendMail({ to: user.email, subject: "Orane Pulse vault code", text: `Your code to reveal ${a.system} / ${a.loginId} is ${code}. It works once, for 10 minutes. If this was not you, tell your Admin.` });
  await audit("SVC_REVEAL_CODE_SENT", { userId: user.id, entity: "ServiceAccount", entityId: a.id });
  return { sentTo: user.email.replace(/^(.).*(@.*)$/, "$1•••$2") };
}

/** Step 2: checks the code and returns the password once. */
export async function revealServiceAccount(accountId: string, code: string) {
  const user = await vaultUser();
  const a = await db.serviceAccount.findUnique({ where: { id: accountId } });
  if (!a || !canRevealAccount(user, a)) throw new Error("Not allowed");
  if (!(await verifyOtp(user.id, "VAULT", String(code)))) {
    await audit("SVC_REVEAL_FAILED", { userId: user.id, entity: "ServiceAccount", entityId: a.id });
    return { ok: false as const, error: "Wrong or expired code." };
  }
  await audit("SVC_REVEAL", { userId: user.id, entity: "ServiceAccount", entityId: a.id, detail: { system: a.system, loginId: a.loginId } });
  return { ok: true as const, password: unseal(a) };
}

// ---------------------------------------------------------------- Team Access Register (no passwords)
const Reg = z.object({
  id: z.string().optional(), programId: z.string().optional(), userId: z.string().optional(), person: z.string().trim().max(120).optional(),
  system: z.string().trim().min(1).max(80), loginId: z.string().trim().max(120).optional(), status: z.enum(REGISTER_STATUSES),
  expiresOn: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(), note: z.string().max(500).optional(),
});

function inScope(scope: string[] | "ALL" | null, programId: string | null) {
  if (scope === "ALL") return true;
  return !!scope && !!programId && scope.includes(programId);
}

export async function saveRegisterEntry(form: FormData) {
  const user = await vaultUser();
  const scope = registerScope(user);
  const v = Reg.parse(Object.fromEntries(form));
  const programId = v.programId || null;
  if (!inScope(scope, programId)) redirect("/vault?tab=register&e=" + encodeURIComponent("Pick one of your programs."));
  const u = v.userId ? await db.user.findUnique({ where: { id: v.userId }, select: { id: true, name: true } }) : null;
  const person = u?.name ?? v.person;
  if (!person) redirect("/vault?tab=register&e=" + encodeURIComponent("Pick the person."));
  const data = { programId, userId: u?.id ?? null, person: person!, system: v.system, loginId: v.loginId || null, status: v.status, expiresOn: v.expiresOn ? new Date(v.expiresOn + "T00:00:00Z") : null, note: v.note || null };
  if (v.id) {
    const e = await db.accessRegisterEntry.findUnique({ where: { id: v.id } });
    if (!e || !inScope(scope, e.programId)) throw new Error("Not allowed");
    await db.accessRegisterEntry.update({ where: { id: v.id }, data });
  } else await db.accessRegisterEntry.upsert({ where: { person_system: { person: data.person, system: data.system } }, update: data, create: data });
  await audit("ACCESS_REGISTER_SAVED", { userId: user.id, entity: "AccessRegisterEntry", entityId: v.id, detail: { person: data.person, system: data.system, status: data.status } });
  revalidatePath("/vault");
  redirect("/vault?tab=register&saved=1");
}

export async function importRegister(form: FormData) {
  const user = await vaultUser();
  const scope = registerScope(user);
  if (!scope) throw new Error("Not allowed");
  const f = form.get("file");
  if (!(f instanceof File) || f.size > 2_000_000) redirect("/vault?tab=register&e=" + encodeURIComponent("Choose a CSV file under 2 MB."));
  const rows = parseRegisterCsv(await (f as File).text());
  const programs = await db.program.findMany({ select: { id: true, code: true } });
  const users = await db.user.findMany({ select: { id: true, email: true, name: true } });
  let n = 0; const errors: string[] = [];
  for (const [i, r] of rows.entries()) {
    const p = programs.find((x) => x.code.toLowerCase() === (r["program code"] ?? "").toLowerCase());
    const u = users.find((x) => x.email.toLowerCase() === (r["person email"] ?? "").toLowerCase());
    const person = u?.name ?? r["person name"];
    const status = REGISTER_STATUSES.find((s) => s.toLowerCase() === (r["status"] ?? "active").toLowerCase()) ?? "Active";
    if (!person || !r["system"]) { errors.push(`Row ${i + 2}: person and system are needed`); continue; }
    if (!inScope(scope, p?.id ?? null)) { errors.push(`Row ${i + 2}: program ${r["program code"] || "(blank)"} is not one of yours`); continue; }
    const exp = /^\d{4}-\d{2}-\d{2}$/.test(r["expires on"] ?? "") ? new Date(r["expires on"] + "T00:00:00Z") : null;
    const data = { programId: p?.id ?? null, userId: u?.id ?? null, person, system: r["system"], loginId: r["login id"] || null, status, expiresOn: exp, note: r["note"] || null };
    await db.accessRegisterEntry.upsert({ where: { person_system: { person, system: data.system } }, update: data, create: data });
    n++;
  }
  await audit("ACCESS_REGISTER_IMPORTED", { userId: user.id, entity: "AccessRegisterEntry", detail: { rows: n, errors: errors.length } });
  revalidatePath("/vault");
  redirect(`/vault?tab=register&imported=${n}${errors.length ? "&e=" + encodeURIComponent(errors.slice(0, 5).join("; ")) : ""}`);
}

// ---------------------------------------------------------------- unlock with an emailed code (org setting)
type EntryOut = { id: string; system: string; host: string | null; folder: string | null; cipher: string; iv: string; changedAt: string; changeDue: boolean };

export async function requestVaultUnlockCode() {
  const user = await vaultUser();
  const code = await issueOtp(user.id, "VAULT");
  await sendMail({ to: user.email, subject: "Orane Pulse vault code", text: `Your code to open My Vault is ${code}. It works once, for 10 minutes. If this was not you, tell your Admin.` });
  await audit("VAULT_UNLOCK_CODE_SENT", { userId: user.id, entity: "Vault", entityId: user.id });
  return { sentTo: user.email.replace(/^(.).*(@.*)$/, "$1•••$2") };
}

/** With "Passphrase + Emailed Code", the encrypted entries are only sent after the code checks out. */
export async function openVaultWithCode(code: string): Promise<{ ok: true; entries: EntryOut[] } | { ok: false; error: string }> {
  const user = await vaultUser();
  if (!(await verifyOtp(user.id, "VAULT", String(code)))) {
    await audit("VAULT_UNLOCK_FAILED", { userId: user.id, entity: "Vault", entityId: user.id, detail: { reason: "code" } });
    return { ok: false, error: "Wrong or expired code." };
  }
  const rows = await db.vaultEntry.findMany({ where: { userId: user.id }, orderBy: [{ folder: "asc" }, { system: "asc" }] });
  return { ok: true, entries: rows.map((e) => ({ id: e.id, system: e.system, host: e.host, folder: e.folder, cipher: e.cipher, iv: e.iv, changedAt: e.changedAt.toISOString(), changeDue: changeDue(e.changedAt) })) };
}
