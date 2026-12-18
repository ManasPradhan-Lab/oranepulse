import "server-only";
// Data for the mobile app (/m): the same records and permissions as the desktop, cut to what a phone needs.
import type { CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { assignedTo } from "@/lib/assignees";
import { bucket, type Bucket } from "@/lib/insight/mypulse";
import { canEditItem, isCustomer, programScope, roleIn } from "@/lib/permissions";
import { rag, rollup } from "@/lib/progress";
import { SELF_CODES } from "@/lib/people";
import { visibleMeetings } from "@/server/meetings/queries";
import { dayOf, occursOn } from "@/server/meetings/recurrence";

export const MANAGER_ROLES = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"];
export const isManager = (u: CurrentUser) => [u.orgRole, ...u.memberships.map((m) => m.role)].some((r) => MANAGER_ROLES.includes(r));

const taskInclude = { module: { select: { code: true, stream: { select: { program: { select: { code: true, number: true } } } } } }, waitsOn: { select: { blocker: { select: { status: true } } } } } as const;

function scoped(u: CurrentUser) {
  const scope = programScope(u);
  return scope === "ALL" ? {} : { module: { stream: { programId: { in: scope } } } };
}

/** My open tasks (lead, co-owner or one of several assignees), bucketed like MyPulse. */
export async function myWork(u: CurrentUser, now = new Date()) {
  const rows = await db.task.findMany({
    where: { kind: "TASK", status: { not: "COMPLETE" }, ...assignedTo(u.id), ...scoped(u) },
    include: taskInclude, orderBy: [{ plannedEnd: "asc" }, { ref: "asc" }], take: 400,
  });
  const tasks = rows.map((t) => ({
    id: t.id, ref: t.ref, title: t.title, status: t.status, pct: t.pctComplete, plannedEnd: t.plannedEnd,
    program: t.module.stream.program.code, module: t.module.code,
    waiting: t.waitsOn.some((w) => w.blocker.status !== "COMPLETE"),
    bucket: bucket(t, now) as Bucket,
  }));
  return tasks;
}
export type MobileTask = Awaited<ReturnType<typeof myWork>>[number];

/** Meetings today that I attend or organise (recurring ones included). */
export async function meetingsToday(u: CurrentUser, now = new Date()) {
  const day = dayOf(now);
  const all = await visibleMeetings(u);
  return all
    .filter((m) => occursOn(m, day) && (m.attendees.some((a) => a.userId === u.id) || m.createdById === u.id))
    .map((m) => {
      const t = new Date(day.getTime() + (m.start.getTime() - dayOf(m.start).getTime()));
      return { id: m.id, ref: m.ref, title: m.title, at: t, durationMin: m.durationMin, location: m.location, customer: m.customer };
    })
    .sort((a, b) => +a.at - +b.at);
}

/** Today's attendance mark for me, if I'm a resource (people register). */
export async function myAttendance(u: CurrentUser, now = new Date()) {
  const res = await db.resource.findUnique({ where: { userId: u.id }, select: { id: true } });
  if (!res) return null;
  const date = dayOf(now);
  const row = await db.attendance.findUnique({ where: { resourceId_date: { resourceId: res.id, date } } });
  return { resourceId: res.id, date: date.toISOString().slice(0, 10), code: row?.code ?? null, codes: SELF_CODES };
}

/** Programs I can see, with progress, RAG and late tasks (seniors' Pulse tab; customers see theirs, no money). */
export async function pulse(u: CurrentUser, now = new Date()) {
  const scope = programScope(u);
  const programs = await db.program.findMany({
    where: { closedAt: null, ...(scope === "ALL" ? {} : { id: { in: scope } }) },
    select: { id: true, code: true, number: true, name: true, ragGreen: true, ragAmber: true },
    orderBy: { number: "asc" },
  });
  const out = [];
  for (const p of programs) {
    const tasks = await db.task.findMany({ where: { module: { stream: { programId: p.id } } }, select: { kind: true, plannedStart: true, plannedEnd: true, pctComplete: true } });
    const r = rollup(tasks, now);
    out.push({ ...p, ...r, rag: rag(r.actual, r.expected, p.ragGreen, p.ragAmber) });
  }
  const openDeps = await db.dependency.count({ where: { status: { not: "CLOSED" }, ...(scope === "ALL" ? {} : { programId: { in: scope } }) } });
  return { programs: out, openDeps, customer: isCustomer(u.orgRole) };
}

/** Modules I may add a task to (my own task at least). */
export async function addTargets(u: CurrentUser) {
  const scope = programScope(u);
  const programs = await db.program.findMany({
    where: { closedAt: null, ...(scope === "ALL" ? {} : { id: { in: scope } }) },
    select: { id: true, code: true, number: true, streams: { select: { modules: { select: { id: true, code: true, name: true }, orderBy: { code: "asc" } } } } },
    orderBy: { number: "asc" },
  });
  return programs
    .filter((p) => { const r = roleIn(u, p.id); return r && canEditItem(r, "PLAN", true); })
    .map((p) => ({ id: p.id, code: p.code, number: p.number, modules: p.streams.flatMap((s) => s.modules) }))
    .filter((p) => p.modules.length);
}
