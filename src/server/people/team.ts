import "server-only";
// The Team pane: the signed-in user's team with today's attendance and who is on Pulse now.
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { utcDate } from "@/lib/people";
import { loadViewer, scopedPeople, todayIso } from "./context";

export const ONLINE_MINUTES = 5;

export async function teamOf(user: CurrentUser) {
  if (user.orgRole.startsWith("CUST_")) return [];
  const v = await loadViewer(user);
  const visible = await scopedPeople(v, {});
  const me = visible.find((p) => p.id === v.resourceId);
  const myModules = new Set(me?.allocations.map((a) => a.moduleId).filter(Boolean) as string[]);
  const myPrograms = new Set(user.memberships.filter((m) => ["PROGRAM_MGR", "DELIVERY_MGR"].includes(m.role)).map((m) => m.programId));
  const team = visible.filter((p) => p.id !== v.resourceId && (
    p.managerId === user.id || p.allocations.some((a) => (a.moduleId && (myModules.has(a.moduleId) || v.ledModuleIds.includes(a.moduleId))) || myPrograms.has(a.programId))
  ));
  if (me?.managerId) {
    const boss = visible.find((p) => p.userId === me.managerId) ?? (await db.resource.findFirst({ where: { userId: me.managerId }, include: { allocations: { include: { program: true, module: true } }, manager: true } }));
    if (boss && !team.some((t) => t.id === boss.id)) team.unshift(boss as (typeof team)[number]);
  }
  const ids = team.map((t) => t.id);
  const userIds = team.map((t) => t.userId).filter(Boolean) as string[];
  const [marks, seen] = await Promise.all([
    db.attendance.findMany({ where: { resourceId: { in: ids }, date: utcDate(todayIso()) } }),
    db.presence.findMany({ where: { userId: { in: userIds }, lastSeen: { gte: new Date(Date.now() - ONLINE_MINUTES * 60e3) } } }),
  ]);
  const code = new Map(marks.map((m) => [m.resourceId, m.code]));
  const online = new Set(seen.map((s) => s.userId));
  const today = utcDate(todayIso());
  const mail = new Map((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  return team.map((t) => ({
    id: t.id, name: t.name, role: t.designation ?? "", boss: t.userId != null && t.userId === me?.managerId,
    status: !t.attendanceApplicable ? "" : code.get(t.id) ?? (t.status === "LONG_LEAVE" && t.leaveFrom && t.leaveTo && t.leaveFrom <= today && t.leaveTo >= today ? "L" : ""),
    online: t.userId ? online.has(t.userId) : false,
    phone: t.phone ?? "", email: t.email ?? (t.userId ? mail.get(t.userId) ?? "" : ""),
  })).sort((a, b) => Number(b.boss) - Number(a.boss) || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}
