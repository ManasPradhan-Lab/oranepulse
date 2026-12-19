import "server-only";
// Team roll-up for the Performance tab (Manas, 19 Dec): the engineers' tasks roll up to their Module Lead, and every task
// of a program rolls up to its Program Manager and Delivery Manager, then to the Portfolio Manager. Same 13-week window
// as the personal profile. Rules in src/lib/rollup.ts; how the average works is the per-program setting perf.rollupMethod.
import { db } from "@/lib/db";
import { addDaysIso, utcDate } from "@/lib/people";
import { getSetting } from "@/lib/settings";
import { allocSummary, combine, rollUp, withSubModules, type RollupMethod, type RTask, type TeamScore } from "@/lib/rollup";
import { todayIso } from "./context";
import { performanceMany } from "./performance";

const ROLE_LABEL = { MODULE_LEAD: "Module Lead", PROGRAM_MGR: "Program Manager", DELIVERY_MGR: "Delivery Manager", PORTFOLIO_MGR: "Portfolio Manager" } as const;
type Level = keyof typeof ROLE_LABEL;

export type RollupRow = {
  key: string;
  level: Level;
  role: string;
  label: string;
  href: string | null;
  /** The program of a Module Lead, Program or Delivery Manager row (null for a portfolio). */
  programId: string | null;
  team: TeamScore;
  alloc: ReturnType<typeof allocSummary>;
  /** Portfolio rows: one line per program. */
  breakdown?: { label: string; href: string; due: number; done: number; productivity: number | null; discipline: number | null }[];
};

export async function teamRollup(userId: string | null) {
  if (!userId) return null;
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, orgRole: true, memberships: { select: { programId: true, role: true } } } });
  if (!user) return null;
  const today = todayIso();
  const from = addDaysIso(today, -91);

  const led = await db.module.findMany({ where: { leadId: userId, stream: { program: { closedAt: null } } }, select: { id: true, stream: { select: { programId: true } } } });
  const progRoles = user.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "DELIVERY_MGR");
  let pfm = user.memberships.filter((m) => m.role === "PORTFOLIO_MGR").map((m) => m.programId);
  // A Portfolio Manager by org role with no program named for them looks after every open program.
  if (!pfm.length && user.orgRole === "PORTFOLIO_MGR") pfm = (await db.program.findMany({ where: { closedAt: null }, select: { id: true } })).map((p) => p.id);

  const programIds = [...new Set([...led.map((m) => m.stream.programId), ...progRoles.map((m) => m.programId), ...pfm])];
  if (!programIds.length) return null;
  const programs = await db.program.findMany({
    where: { id: { in: programIds }, closedAt: null },
    select: { id: true, code: true, name: true, portfolio: { select: { id: true, name: true } }, streams: { select: { modules: { select: { id: true, code: true, name: true, parentId: true } } } } },
  });
  if (!programs.length) return null;
  const open = new Set(programs.map((p) => p.id));

  const [tasksRaw, allocs, methods, subMods] = await Promise.all([
    db.task.findMany({
      where: { kind: "TASK", plannedEnd: { gte: utcDate(from), lt: utcDate(today) }, module: { stream: { programId: { in: [...open] } } } },
      select: { id: true, status: true, plannedEnd: true, actualEnd: true, effortDays: true, ownerId: true, coOwnerId: true, moduleId: true, module: { select: { stream: { select: { programId: true } } } }, assignees: { select: { userId: true } } },
    }),
    db.allocation.findMany({ where: { programId: { in: [...open] } }, select: { programId: true, moduleId: true, pct: true } }),
    Promise.all(programs.map(async (p) => [p.id, (await getSetting(p.id, "perf.rollupMethod")) as RollupMethod] as const)).then((x) => new Map(x)),
    Promise.all(programs.map(async (p) => [p.id, await getSetting(p.id, "perf.leadSubModules")] as const)).then((x) => new Map(x)),
  ]);
  const tasks = tasksRaw.map((t) => ({
    id: t.id, status: t.status, plannedEnd: t.plannedEnd, actualEnd: t.actualEnd, effortDays: t.effortDays, moduleId: t.moduleId, programId: t.module.stream.programId,
    people: [...new Set([t.ownerId, t.coOwnerId, ...t.assignees.map((a) => a.userId)].filter((x): x is string => !!x))],
  }));

  // Timesheet hours booked on each task (by anyone), for effort accuracy.
  const booked = new Map<string, number>();
  if (tasks.length) {
    const lines = await db.timesheetLine.findMany({ where: { taskId: { in: tasks.map((t) => t.id) } }, select: { taskId: true, hours: true } });
    for (const l of lines) booked.set(l.taskId!, (booked.get(l.taskId!) ?? 0) + l.hours.reduce((a, b) => a + b, 0));
  }

  // Discipline of everyone on these tasks (their personal score), batched.
  const uids = [...new Set(tasks.flatMap((t) => t.people))];
  const res = await db.resource.findMany({ where: { userId: { in: uids } }, select: { id: true, userId: true, attendanceApplicable: true } });
  const perf = await performanceMany(res.map((r) => ({ resourceId: r.id, userId: r.userId, attendance: r.attendanceApplicable })));
  const discipline = new Map(res.map((r) => [r.userId!, perf.get(r.id)?.discipline ?? null]));

  const score = (programId: string, ts: RTask[]) => rollUp(methods.get(programId) ?? "TASKS", ts, booked, discipline);
  const rows: RollupRow[] = [];
  const byProg = new Map(programs.map((p) => [p.id, p]));

  // Module Lead: one row per program, over the modules they lead (and sub-modules, per setting).
  for (const p of programs) {
    const mine = led.filter((m) => m.stream.programId === p.id).map((m) => m.id);
    if (!mine.length) continue;
    const all = p.streams.flatMap((s) => s.modules);
    const scope = new Set(subMods.get(p.id) ? withSubModules(mine, all) : mine);
    const names = all.filter((m) => mine.includes(m.id)).map((m) => m.code || m.name);
    rows.push({
      key: `ML-${p.id}`, level: "MODULE_LEAD", role: ROLE_LABEL.MODULE_LEAD, label: `${p.code} · ${names.join(", ")}`, href: `/programs/${p.code}`, programId: p.id,
      team: score(p.id, tasks.filter((t) => scope.has(t.moduleId))),
      alloc: allocSummary(allocs.filter((a) => a.programId === p.id && a.moduleId && scope.has(a.moduleId)).map((a) => a.pct)),
    });
  }
  // Program Manager and Delivery Manager: every task in the program.
  for (const m of progRoles) {
    const p = byProg.get(m.programId);
    if (!p) continue;
    const level = m.role as Level;
    rows.push({
      key: `${level}-${p.id}`, level, role: ROLE_LABEL[level], label: `${p.code} ${p.name}`, href: `/programs/${p.code}`, programId: p.id,
      team: score(p.id, tasks.filter((t) => t.programId === p.id)),
      alloc: allocSummary(allocs.filter((a) => a.programId === p.id).map((a) => a.pct)),
    });
  }
  // Portfolio Manager: one row per portfolio, each program scored by its own setting, then weighted by tasks.
  const ports = new Map<string, typeof programs>();
  for (const id of pfm) {
    const p = byProg.get(id);
    if (p) ports.set(p.portfolio.id, [...(ports.get(p.portfolio.id) ?? []), p]);
  }
  for (const [pid, ps] of ports) {
    const per = ps.map((p) => ({ p, team: score(p.id, tasks.filter((t) => t.programId === p.id)) }));
    const all = combine(per.map((x) => x.team));
    const inPort = new Set(ps.map((p) => p.id));
    const ts = tasks.filter((t) => inPort.has(t.programId));
    const pooled = rollUp("TASKS", ts, booked, discipline);
    rows.push({
      key: `PFM-${pid}`, level: "PORTFOLIO_MGR", role: ROLE_LABEL.PORTFOLIO_MGR, label: ps[0].portfolio.name, href: null, programId: null,
      team: { ...pooled, method: per.every((x) => x.team.method === "PEOPLE") ? "PEOPLE" : "TASKS", productivity: all.productivity, discipline: all.discipline },
      alloc: allocSummary(allocs.filter((a) => inPort.has(a.programId)).map((a) => a.pct)),
      breakdown: per.map(({ p, team }) => ({ label: `${p.code} ${p.name}`, href: `/programs/${p.code}`, due: team.due, done: team.done, productivity: team.productivity, discipline: team.discipline })),
    });
  }
  // A team with no tasks due and nobody allocated says nothing; leave it out.
  const shown = rows.filter((r) => r.team.due > 0 || r.alloc.headcount > 0);
  if (!shown.length) return null;
  const names = new Map((await db.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const resOf = new Map(res.map((r) => [r.userId!, r.id]));
  return { from, rows: shown, names: Object.fromEntries(names), resourceOf: Object.fromEntries(resOf) };
}
