"use server";
// Admin › Resource Contacts: edit email and phone in a grid, set a password or send a reset code. Admin only.
// Passwords are never shown or stored readable: only a bcrypt hash is kept, and the log records that it changed, never the value.
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { sendMail } from "@/lib/mail";
import { issueOtp, OTP_MINUTES } from "@/lib/otp";
import { ALL_ROLES, canEdit, isCustomer } from "@/lib/permissions";
import { adminPasswordProblem, cleanEmail, cleanPhone, emailProblem, phoneProblem } from "@/lib/contacts";
import { syncFromResource, syncFromUser } from "@/lib/personSync";

async function requireAdmin() {
  const user = await requireUser();
  if (user.orgRole !== "ADMIN" || !canEdit(user.orgRole, "ADMIN")) throw new Error("Only Admin can change contacts and passwords.");
  return user;
}

const Edit = z.object({ key: z.string().regex(/^[ru]:.+$/), email: z.string().max(300), phone: z.string().max(80) });
export type SaveResult = { saved: number; errors: { key: string; field: "email" | "phone"; message: string }[] };

/** Saves the changed rows of the grid. Each row is checked and saved on its own; a bad row does not stop the others. */
export async function saveContacts(edits: { key: string; email: string; phone: string }[]): Promise<SaveResult> {
  const admin = await requireAdmin();
  const rows = z.array(Edit).max(2000).parse(edits);
  const out: SaveResult = { saved: 0, errors: [] };
  for (const r of rows) {
    const id = r.key.slice(2);
    const email = cleanEmail(r.email), phone = cleanPhone(r.phone);
    const res = r.key.startsWith("r:") ? await db.resource.findUnique({ where: { id }, include: { user: true } }) : null;
    const user = res ? res.user : r.key.startsWith("u:") ? await db.user.findUnique({ where: { id } }) : null;
    if (!res && !user) { out.errors.push({ key: r.key, field: "email", message: "This person no longer exists." }); continue; }
    const ep = emailProblem(email, !!user), pp = res ? phoneProblem(phone) : null;
    if (ep) out.errors.push({ key: r.key, field: "email", message: ep });
    if (pp) out.errors.push({ key: r.key, field: "phone", message: pp });
    if (ep || pp) continue;
    if (res && !user && email) {
      // No login yet: the email becomes their sign-in, so it must not be someone else's.
      const taken = await db.user.findUnique({ where: { email }, include: { resource: { select: { id: true } } } });
      if (taken?.resource && taken.resource.id !== res.id) { out.errors.push({ key: r.key, field: "email", message: `${email} is already ${taken.name}'s sign-in.` }); continue; }
    }
    if (user && email !== user.email) {
      const taken = await db.user.findUnique({ where: { email } });
      if (taken && taken.id !== user.id) { out.errors.push({ key: r.key, field: "email", message: `${email} is already ${taken.name}'s sign-in email.` }); continue; }
    }
    const before = { email: (user?.email ?? res?.email) || "", phone: res?.phone ?? "" };
    const after = { email, phone: res ? phone : before.phone };
    if (before.email === after.email && before.phone === after.phone) continue;
    await db.$transaction(async (tx) => {
      if (user && email !== user.email) await tx.user.update({ where: { id: user.id }, data: { email } });
      if (res) await tx.resource.update({ where: { id: res.id }, data: { email: email || null, phone: phone || null } });
    });
    // Every resource is a user: an email typed for someone with no login creates it (OTP sign-in).
    const note = res ? await syncFromResource(db, res.id) : await syncFromUser(db, user!.id);
    if (note.userCreated) await audit("USER_CREATED", { userId: admin.id, entity: "User", entityId: note.userCreated, detail: { email, fromResource: res!.id, via: "Resource Contacts" } });
    if (note.problem) out.errors.push({ key: r.key, field: "email", message: note.problem });
    const changed = (["email", "phone"] as const).filter((f) => before[f] !== after[f]);
    await audit("RESOURCE_CONTACT_UPDATED", {
      userId: admin.id, entity: res ? "Resource" : "User", entityId: res?.id ?? user!.id,
      summary: `changed ${changed.join(" and ")} of ${res?.name ?? user!.name}`,
      detail: { changes: Object.fromEntries(changed.map((f) => [f, { from: before[f] || null, to: after[f] || null }])), signInEmailChanged: !!user && before.email !== after.email },
    });
    out.saved++;
  }
  revalidatePath("/admin");
  return out;
}

const SetPw = z.object({ key: z.string().regex(/^[ru]:.+$/), password: z.string().max(200), role: z.string().optional(), notify: z.boolean() });
export type PwResult = { ok: true; message: string } | { ok: false; message: string };

/** Admin gives a password. For a resource with no Pulse account yet, this creates the account (with the role picked). Ends the person's other sessions. */
export async function setPassword(input: { key: string; password: string; role?: string; notify: boolean }): Promise<PwResult> {
  const admin = await requireAdmin();
  const v = SetPw.parse(input);
  const problem = adminPasswordProblem(v.password);
  if (problem) return { ok: false, message: problem };
  const id = v.key.slice(2);
  const res = v.key.startsWith("r:") ? await db.resource.findUnique({ where: { id }, include: { user: true } }) : null;
  let user = res ? res.user : await db.user.findUnique({ where: { id } });
  if (!res && !user) return { ok: false, message: "This person no longer exists." };
  const hash = await bcrypt.hash(v.password, 10);
  let created = false;
  if (!user) {
    // A resource without a login: create the Pulse account from the resource record.
    const email = cleanEmail(res!.email ?? "");
    if (emailProblem(email, true)) return { ok: false, message: "Add and save this person's email first: it becomes their sign-in." };
    if (await db.user.findUnique({ where: { email } })) return { ok: false, message: `${email} already has a Pulse account. Link it in People › Resources, or use another email.` };
    const role = ALL_ROLES.find((r) => r === v.role) as Role | undefined;
    if (!role || isCustomer(role)) return { ok: false, message: "Pick the Org Role for the new account." };
    user = await db.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { active: true, name: res!.name, email, orgRole: role, title: res!.designation || null, passwordHash: hash } });
      await tx.resource.update({ where: { id: res!.id }, data: { userId: u.id } });
      return u;
    });
    created = true;
    await audit("USER_CREATED", { userId: admin.id, entity: "User", entityId: user.id, detail: { email, role, fromResource: res!.id } });
  } else {
    await db.user.update({ where: { id: user.id }, data: { passwordHash: hash, sessionVersion: { increment: 1 } } });
    await db.pushToken.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
  }
  await audit("PASSWORD_SET_BY_ADMIN", { userId: admin.id, entity: "User", entityId: user.id, detail: { for: user.email, accountCreated: created, emailed: v.notify } });
  if (v.notify) {
    await sendMail({
      to: user.email,
      subject: created ? "Your Orane Pulse account is ready" : "Your Orane Pulse password was changed",
      text: created
        ? `Hello ${user.name},\n\nAn administrator made an Orane Pulse account for you. Sign in with ${user.email}: use the password the administrator gives you, or click "Send OTP" for an emailed code. You can change it any time with "Forgot Password?" on the sign-in page.`
        : `Hello ${user.name},\n\nAn administrator set a new password for your Orane Pulse account, and you were signed out on your devices. Ask the administrator for it, or set your own with "Forgot Password?" on the sign-in page.\nIf you did not expect this, tell your administrator.`,
    }).catch((e) => console.error("[contacts] mail failed", e));
  }
  revalidatePath("/admin");
  return { ok: true, message: created ? `Account created for ${user.name}. Give them the password now: it is not shown again.` : `New password set for ${user.name}. They were signed out everywhere. It is not shown again.` };
}

/** Reset: removes the current password, signs the person out everywhere and emails them a code to choose a new one. */
export async function sendPasswordReset(input: { key: string }): Promise<PwResult> {
  const admin = await requireAdmin();
  const key = z.string().regex(/^[ru]:.+$/).parse(input.key);
  const id = key.slice(2);
  const res = key.startsWith("r:") ? await db.resource.findUnique({ where: { id }, include: { user: true } }) : null;
  const user = res ? res.user : await db.user.findUnique({ where: { id } });
  if (!user) return { ok: false, message: "No Pulse account yet. Use Set Password to create one." };
  if (!user.active) return { ok: false, message: `${user.name}'s account is disabled. Turn it on in Users first.` };
  if (user.id === admin.id) return { ok: false, message: "Use Forgot Password? on the sign-in page for your own account." };
  await db.user.update({ where: { id: user.id }, data: { passwordHash: null, sessionVersion: { increment: 1 } } });
  const code = await issueOtp(user.id, "RESET");
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  await sendMail({
    to: user.email,
    subject: "Reset your Orane Pulse password",
    text: `Hello ${user.name},\n\nAn administrator reset your Orane Pulse password. Your code is ${code}. It works once and expires in ${OTP_MINUTES} minutes.\n` +
      `Open ${base}/login/reset?email=${encodeURIComponent(user.email)}&sent=1 and choose a new password. If the code expires, use "Forgot Password?" to get a new one.`,
  }).catch((e) => console.error("[contacts] mail failed", e));
  await audit("PASSWORD_RESET_BY_ADMIN", { userId: admin.id, entity: "User", entityId: user.id, detail: { for: user.email } });
  revalidatePath("/admin");
  return { ok: true, message: `Reset code emailed to ${user.email}. Their old password no longer works and they were signed out.` };
}
