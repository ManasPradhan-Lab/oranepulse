"use server";
// Admin › Users right-hand panel: edit every field of a user (name, email = sign-in, location, phone, role, title, active)
// and delete permanently. Admin only. Location and phone live on the person's Resource record (one phone field, PR #24).
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEdit, isCustomer, ALL_ROLES } from "@/lib/permissions";
import { cleanEmail, cleanPhone, emailProblem, phoneProblem } from "@/lib/contacts";
import { deleteImpact, deleteUserEverywhere } from "./deleteUser";
import type { Role } from "@prisma/client";
import { syncAllPeople, syncFromUser } from "@/lib/personSync";
import { handoverBeforeLeaving } from "@/server/handover/core";

async function requireAdmin() {
  const user = await requireUser();
  if (!canEdit(user.orgRole, "ADMIN")) throw new Error("Only Admin can change users.");
  return user;
}
export type PanelResult = { ok: boolean; message: string; needReplacement?: boolean };

const Profile = z.object({
  id: z.string(), name: z.string().trim().min(2, "Add the full name.").max(120), email: z.string().max(300), location: z.string().trim().max(120), phone: z.string().max(80),
  orgRole: z.string(), title: z.string().trim().max(120), active: z.boolean(), globalAccess: z.boolean(), customerId: z.string().optional(),
  replacementResourceId: z.string().nullish(),
});

export async function saveUserProfile(input: z.input<typeof Profile>): Promise<PanelResult> {
  const admin = await requireAdmin();
  const p = Profile.safeParse(input);
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Check the form." };
  const v = p.data;
  const u = await db.user.findUnique({ where: { id: v.id }, include: { resource: true } });
  if (!u) return { ok: false, message: "This user no longer exists." };
  const email = cleanEmail(v.email), phone = cleanPhone(v.phone);
  const role = ALL_ROLES.find((r) => r === v.orgRole) as Role | undefined;
  const problem = emailProblem(email, true) ?? phoneProblem(phone);
  if (problem) return { ok: false, message: problem };
  if (!role) return { ok: false, message: "Pick the Org Role." };
  if (isCustomer(u.orgRole) !== isCustomer(role)) return { ok: false, message: "An account cannot move between customer and internal roles." };
  const customerId = isCustomer(role) ? v.customerId || u.customerId : null;
  if (isCustomer(role) && !customerId) return { ok: false, message: "Pick the customer." };
  if (u.id === admin.id && (!v.active || role !== "ADMIN")) return { ok: false, message: "You cannot remove your own Admin access." };
  if (email !== u.email) {
    const clash = await db.user.findUnique({ where: { email } });
    if (clash) return { ok: false, message: `${email} is already ${clash.name}'s sign-in.` };
  }
  if (v.globalAccess && isCustomer(role)) return { ok: false, message: "Customer accounts cannot be Global Users." };
  const before = { name: u.name, email: u.email, role: u.orgRole, title: u.title ?? "", active: u.active, globalAccess: u.globalAccess, customerId: u.customerId, location: u.resource?.location ?? "", phone: u.resource?.phone ?? "" };
  const after = { name: v.name, email, role, title: v.title, active: v.active, globalAccess: v.globalAccess, customerId, location: v.location, phone };
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
  if (!changed.length) return { ok: true, message: "No changes." };
  // Inactive (Manas 19 Dec): "Who is the replacement resource?" first; their open work moves before the login goes off.
  let handNote = "";
  if (u.active && !v.active) {
    const h = await handoverBeforeLeaving(admin, { resourceId: u.resource?.id ?? null, userId: u.id, name: u.name }, v.replacementResourceId, "login set to Inactive");
    if (h.error) return { ok: false, message: h.error, needReplacement: true };
    handNote = h.note;
  }
  const signOut = (u.active && !v.active) || email !== u.email;
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: u.id }, data: { name: v.name, email, orgRole: role, title: v.title || null, active: v.active, globalAccess: v.globalAccess, customerId, ...(signOut ? { sessionVersion: { increment: 1 } } : {}) } });
    if (u.resource) await tx.resource.update({ where: { id: u.resource.id }, data: { location: v.location || null, phone: phone || null, email } });
    else if (v.location || phone) {
      // No resource record yet: make one so location and phone have a home (same id style as the imports).
      const id = `RES-${v.name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`;
      await tx.resource.create({ data: { id, name: v.name, userId: u.id, email, location: v.location || null, phone: phone || null, designation: v.title || null } });
    }
  });
  await syncFromUser(db, u.id);
  if (u.active && !v.active) await db.pushToken.deleteMany({ where: { userId: u.id } });
  await audit("USER_UPDATED", { userId: admin.id, entity: "User", entityId: u.id, summary: `changed ${changed.join(", ")} of ${v.name}`, detail: { from: Object.fromEntries(changed.map((k) => [k, before[k]])), to: Object.fromEntries(changed.map((k) => [k, after[k]])) } });
  revalidatePath("/admin");
  return { ok: true, message: `Saved.${signOut ? " They were signed out." : ""}${handNote}` };
}

export async function userDeleteImpact(id: string) {
  await requireAdmin();
  return deleteImpact(z.string().parse(id));
}

export async function deleteUser(input: { id: string; confirmEmail: string; replacementResourceId?: string | null }): Promise<PanelResult> {
  const admin = await requireAdmin();
  const u = await db.user.findUnique({ where: { id: input.id } });
  if (!u) return { ok: false, message: "This user no longer exists." };
  if (u.id === admin.id) return { ok: false, message: "You cannot delete your own account." };
  if (cleanEmail(input.confirmEmail) !== u.email) return { ok: false, message: "Type the user's email exactly to confirm." };
  if (u.orgRole === "ADMIN" && (await db.user.count({ where: { orgRole: "ADMIN", active: true, id: { not: u.id } } })) === 0) return { ok: false, message: "This is the last active Admin." };
  // Delete (Manas 19 Dec): open work goes to the replacement first; completed tasks keep the name (deleteUserEverywhere).
  const res0 = await db.resource.findUnique({ where: { userId: u.id }, select: { id: true } });
  const h = await handoverBeforeLeaving(admin, { resourceId: res0?.id ?? null, userId: u.id, name: u.name }, input.replacementResourceId, "user deleted");
  if (h.error) return { ok: false, message: h.error, needReplacement: true };
  const impact = await deleteImpact(u.id);
  const res = await deleteUserEverywhere(u.id, admin.id);
  await audit("USER_DELETED", { userId: admin.id, entity: "User", entityId: u.id, summary: `deleted user ${u.name} (${u.email})`, detail: { name: u.name, email: u.email, role: u.orgRole, programs: impact.programs, ...res } });
  revalidatePath("/admin");
  return { ok: true, message: `${u.name} was deleted.${h.note} Completed tasks keep their name; other records stay with the name left blank.` };
}

/** Admin › Users › Match Users and Resources: the same additive pass as the one-time backfill. */
export async function matchUsersAndResources(): Promise<PanelResult & { missing: number }> {
  const admin = await requireAdmin();
  const rep = await syncAllPeople(db);
  await audit("PEOPLE_MATCHED", { userId: admin.id, entity: "User", summary: `matched users and resources: ${rep.usersCreated} logins created, ${rep.resourcesCreated} resource records created, ${rep.linked} linked`, detail: { ...rep, missingEmail: rep.missingEmail.length } });
  revalidatePath("/admin");
  const parts = [rep.usersCreated && `${rep.usersCreated} logins created`, rep.resourcesCreated && `${rep.resourcesCreated} resource records created`, rep.linked && `${rep.linked} linked by email`].filter(Boolean);
  return { ok: true, missing: rep.missingEmail.length, message: `${parts.length ? parts.join(", ") + "." : "Already matched."}${rep.missingEmail.length ? ` ${rep.missingEmail.length} resources still need an email.` : ""}${rep.problems.length ? ` ${rep.problems.slice(0, 3).join(" ")}` : ""}` };
}
