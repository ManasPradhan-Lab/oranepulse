import "server-only";
// Loads the signed-in user and people in the shape the rules in src/lib/people.ts need, scoped by those rules.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canSeeAttendance, isoDay, type Person, type Viewer } from "@/lib/people";

export async function loadViewer(user: CurrentUser): Promise<Viewer> {
  const [led, res] = await Promise.all([
    db.module.findMany({ where: { leadId: user.id }, select: { id: true } }),
    db.resource.findUnique({ where: { userId: user.id }, select: { id: true } }),
  ]);
  return {
    userId: user.id, orgRole: user.orgRole, memberships: user.memberships.map((m) => ({ programId: m.programId, role: m.role })),
    ledModuleIds: led.map((m) => m.id), resourceId: res?.id ?? null,
  };
}

export type PeopleFilter = { programId?: string; streamId?: string; moduleId?: string; q?: string; includeExited?: boolean };

const personInclude = {
  allocations: { include: { program: { select: { id: true, code: true, number: true, portfolioId: true } }, module: { select: { id: true, code: true, streamId: true } } } },
  manager: { select: { id: true, name: true } },
} satisfies Prisma.ResourceInclude;
export type PersonRow = Prisma.ResourceGetPayload<{ include: typeof personInclude }>;

export const asPerson = (r: { id: string; managerId: string | null; allocations: { programId: string; moduleId: string | null }[] }): Person =>
  ({ id: r.id, managerId: r.managerId, allocations: r.allocations.map((a) => ({ programId: a.programId, moduleId: a.moduleId })) });

/** People the viewer may see, narrowed by Program / Stream / Module / name filters. */
export async function scopedPeople(v: Viewer, f: PeopleFilter = {}, test: (v: Viewer, p: Person) => boolean = canSeeAttendance) {
  const alloc: Prisma.AllocationWhereInput = {};
  if (f.programId) alloc.programId = f.programId;
  if (f.moduleId) alloc.moduleId = f.moduleId;
  else if (f.streamId) alloc.module = { streamId: f.streamId };
  const where: Prisma.ResourceWhereInput = {
    ...(f.includeExited ? {} : { status: { not: "EXITED" } }),
    ...(Object.keys(alloc).length ? { allocations: { some: { ...alloc, pct: { gt: 0 } } } } : {}),
    ...(f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { designation: { contains: f.q, mode: "insensitive" } }] } : {}),
  };
  const rows = await db.resource.findMany({ where, include: personInclude, orderBy: { name: "asc" } });
  return rows.filter((r) => test(v, asPerson(r)));
}

/** Programs, streams and modules for the filter bar, limited to programs the viewer has people in. */
export async function filterOptions(people: PersonRow[]) {
  const progIds = [...new Set(people.flatMap((p) => p.allocations.map((a) => a.programId)))];
  const programs = await db.program.findMany({
    where: { id: { in: progIds } }, orderBy: { number: "asc" },
    include: { streams: { orderBy: { name: "asc" }, include: { modules: { orderBy: { code: "asc" }, select: { id: true, code: true, name: true } } } } },
  });
  return programs;
}

/** Today as YYYY-MM-DD. Orane runs on India time, so "today" is the IST date (UTC+5:30). */
export const todayIso = () => isoDay(new Date(Date.now() + 330 * 60e3));
