// Every resource is a user (Manas 19 Dec): a Resource and its Pulse account are one person.
// - A resource with an email always has a linked account (OTP sign-in, no password yet). No email = listed for Admin; emails are never invented.
// - Every account has a resource record (customers' with Attendance Applicable off), so the Users and Resources counts match.
// - Shared fields stay in step both ways: name and email on both; phone and location live only on Resource, the photo only on User;
//   a resource marked EXITED switches its account off (switching an account off does not change the staffing status).
// No "server-only": the one-time backfill script (prisma/backfill-people.ts) runs the same code.
import type { Prisma, PrismaClient, Role } from "@prisma/client";
import { isCustomer } from "./permissions";

type Db = PrismaClient | Prisma.TransactionClient;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const validEmail = (s?: string | null) => !!s && EMAIL.test(s.trim()) && s.trim().length <= 200;

/** The org role a new account gets from its resource: Contractor type → Contractor, else Engineer (Admin changes it in Users). */
/** Open positions / TBD rows from imported plans are seats, not people: they never get a login and are not counted. */
export const isPlaceholder = (name: string) => /^(open position|open|tbd|tba|vacant|to be hired|new hire)\b/i.test(name.trim());

export function roleForResource(r: { resourceType?: string | null }): Role {
  return /contract/i.test(r.resourceType ?? "") ? "CONTRACTOR" : "ENGINEER";
}
export const resourceIdFor = (name: string) =>
  `RES-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`;

export type SyncNote = { userCreated?: string; linked?: string; resourceCreated?: string; problem?: string };

/** After a Resource changes: make or link its account and copy name, email and EXITED across. */
export async function syncFromResource(db: Db, resourceId: string): Promise<SyncNote> {
  const r = await db.resource.findUnique({ where: { id: resourceId } });
  if (!r) return {};
  const email = r.email?.trim().toLowerCase() || "";
  if (r.userId) {
    const u = await db.user.findUnique({ where: { id: r.userId } });
    if (!u) return {};
    const data: Prisma.UserUpdateInput = {};
    if (u.name !== r.name) data.name = r.name;
    let problem: string | undefined;
    if (validEmail(email) && email !== u.email) {
      const clash = await db.user.findUnique({ where: { email } });
      if (clash) problem = `${email} is already ${clash.name}'s sign-in, so ${u.name}'s sign-in stays ${u.email}.`;
      else { data.email = email; data.sessionVersion = { increment: 1 }; }
    }
    if (r.status === "EXITED" && u.active) { data.active = false; data.sessionVersion = { increment: 1 }; }
    if (Object.keys(data).length) await db.user.update({ where: { id: u.id }, data });
    return { problem };
  }
  if (!validEmail(email) || isPlaceholder(r.name)) return {};
  const existing = await db.user.findUnique({ where: { email }, include: { resource: { select: { id: true, name: true } } } });
  if (existing) {
    if (existing.resource) return { problem: `${email} is already ${existing.resource.name}'s; ${r.name} has no login until the email is fixed.` };
    await db.resource.update({ where: { id: r.id }, data: { userId: existing.id } });
    if (existing.name !== r.name) await db.user.update({ where: { id: existing.id }, data: { name: r.name } });
    return { linked: existing.id };
  }
  const u = await db.user.create({ data: { name: r.name, email, orgRole: roleForResource(r), title: r.designation, active: r.status !== "EXITED" } });
  await db.resource.update({ where: { id: r.id }, data: { userId: u.id } });
  return { userCreated: u.id };
}

/** After a User changes: make its resource record if missing, and copy name and email across. */
export async function syncFromUser(db: Db, userId: string): Promise<SyncNote> {
  const u = await db.user.findUnique({ where: { id: userId }, include: { resource: true } });
  if (!u) return {};
  if (u.resource) {
    const data: Prisma.ResourceUpdateInput = {};
    if (u.resource.name !== u.name) data.name = u.name;
    if ((u.resource.email ?? "").toLowerCase() !== u.email) data.email = u.email;
    if (Object.keys(data).length) await db.resource.update({ where: { id: u.resource.id }, data });
    return {};
  }
  // A resource that already carries this email but no account: link it rather than make a second record.
  const same = await db.resource.findFirst({ where: { userId: null, email: { equals: u.email, mode: "insensitive" } } });
  if (same) {
    await db.resource.update({ where: { id: same.id }, data: { userId: u.id, name: u.name, email: u.email } });
    return { linked: same.id };
  }
  const cust = isCustomer(u.orgRole);
  const r = await db.resource.create({
    data: { id: resourceIdFor(u.name), name: u.name, email: u.email, userId: u.id, designation: u.title, resourceType: cust ? "Customer" : u.orgRole === "CONTRACTOR" ? "Contractor" : null, attendanceApplicable: !cust, status: u.active ? "ACTIVE" : "EXITED" },
  });
  return { resourceCreated: r.id };
}

export type SyncReport = { usersCreated: number; linked: number; resourcesCreated: number; missingEmail: { id: string; name: string }[]; problems: string[] };

/** Brings every person in line (the one-time backfill, and Admin › Users › Match Users and Resources). Additive: nothing is deleted. */
export async function syncAllPeople(db: PrismaClient): Promise<SyncReport> {
  const rep: SyncReport = { usersCreated: 0, linked: 0, resourcesCreated: 0, missingEmail: [], problems: [] };
  for (const u of await db.user.findMany({ where: { resource: null }, select: { id: true } })) {
    const n = await syncFromUser(db, u.id);
    if (n.resourceCreated) rep.resourcesCreated++;
    if (n.linked) rep.linked++;
  }
  for (const r of await db.resource.findMany({ select: { id: true, name: true, email: true, userId: true }, orderBy: { name: "asc" } })) {
    const n = await syncFromResource(db, r.id);
    if (n.userCreated) rep.usersCreated++;
    if (n.linked) rep.linked++;
    if (n.problem) rep.problems.push(n.problem);
    if (!r.userId && !n.userCreated && !n.linked && !validEmail(r.email) && !isPlaceholder(r.name)) rep.missingEmail.push({ id: r.id, name: r.name });
  }
  return rep;
}
