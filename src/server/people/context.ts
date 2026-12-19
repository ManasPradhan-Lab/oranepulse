import "server-only";
// Loads the signed-in user and people in the shape the rules in src/lib/people.ts need, scoped by those rules.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { isPlaceholder } from "@/lib/personSync";
import { canSeeAttendance, isoDay, type PeopleSettings, type Person, type Viewer } from "@/lib/people";

export async function loadViewer(user: CurrentUser): Promise<Viewer> {
  const dmProgs = user.memberships.filter((m) => m.role === "DELIVERY_MGR").map((m) => m.programId);
  const [led, res, dm] = await Promise.all([
    db.module.findMany({ where: { leadId: user.id }, select: { id: true } }),
    db.resource.findUnique({ where: { userId: user.id }, select: { id: true } }),
    Promise.all(dmProgs.map(async (programId) => ({ programId, on: await getSetting(programId, "people.dmCanEdit") }))).then((x) => x.filter((d) => d.on)),
  ]);
  return {
    userId: user.id, orgRole: user.orgRole, memberships: user.memberships.map((m) => ({ programId: m.programId, role: m.role })),
    ledModuleIds: led.map((m) => m.id), resourceId: res?.id ?? null, dmEditPrograms: dm.map((d) => d.programId),
  };
}

export type PeopleFilter = { programId?: string; streamId?: string; moduleId?: string; q?: string; includeExited?: boolean; attendanceOnly?: boolean };

const personInclude = {
  allocations: { include: { program: { select: { id: true, code: true, number: true, portfolioId: true } }, module: { select: { id: true, code: true, streamId: true } } } },
  manager: { select: { id: true, name: true } },
  user: { select: { email: true } },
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
    ...(f.attendanceOnly ? { attendanceApplicable: true } : {}),
    ...(Object.keys(alloc).length ? { allocations: { some: { ...alloc, pct: { gt: 0 } } } } : {}),
    ...(f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { designation: { contains: f.q, mode: "insensitive" } }] } : {}),
  };
  const rows = await db.resource.findMany({ where, include: personInclude, orderBy: { name: "asc" } });
  // Open positions are vacancies (Resource Requests), never people, even if an old import left one behind.
  return rows.filter((r) => !isPlaceholder(r.name) && test(v, asPerson(r)));
}

/** Programs, streams and modules for the filter bar, limited to programs the viewer has people in. */
export async function filterOptions(people: PersonRow[]) {
  const progIds = [...new Set(people.flatMap((p) => p.allocations.map((a) => a.programId)))];
  const programs = await db.program.findMany({
    where: { id: { in: progIds }, closedAt: null }, orderBy: { number: "asc" },
    include: { streams: { orderBy: { name: "asc" }, include: { modules: { orderBy: { code: "asc" }, select: { id: true, code: true, name: true } } } } },
  });
  return programs;
}

/** Today as YYYY-MM-DD. Orane runs on India time, so "today" is the IST date (UTC+5:30). */
export const todayIso = () => isoDay(new Date(Date.now() + 330 * 60e3));

/** Per-program People settings (src/lib/settings.ts keys people.*) with defaults filled in. */
export async function settingsFor(programIds: string[]): Promise<Map<string, PeopleSettings>> {
  const m = new Map<string, PeopleSettings>();
  for (const id of programIds) {
    const [level, absent, dm] = await Promise.all([getSetting(id, "people.projectLevel"), getSetting(id, "people.unmarkedAbsent"), getSetting(id, "people.dmCanEdit")]);
    m.set(id, { projectLevel: level === "PROGRAM" ? "PROGRAM" : "STREAM", unmarkedAbsent: absent, dmCanEdit: dm });
  }
  return m;
}
