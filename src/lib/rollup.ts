// Team roll-up of performance and allocation (Manas, 19 Dec): every task sits with an engineer; a Module Lead's figure is
// built from all the tasks of the modules they lead, and the Program Manager, Delivery Manager and Portfolio Manager's from
// all the tasks of their programs. Pure functions (no DB) so screens and tests share one rule.
import { productivityScore } from "./people";

/** How a team figure averages its members (per-program setting perf.rollupMethod). */
export type RollupMethod = "TASKS" | "PEOPLE";

export type RTask = {
  id: string;
  status: string;
  plannedEnd: Date | null;
  actualEnd: Date | null;
  effortDays: number | null;
  /** Users on the task: lead owner, co-owner and every assignee. */
  people: string[];
};

export type Parts = { onTime: number | null; throughput: number | null; effortAccuracy: number | null };

/** Task measures over a set of tasks that were due in the window. booked = timesheet hours per task id. */
export function taskParts(tasks: RTask[], booked: Map<string, number>): Parts & { due: number; done: number } {
  const done = tasks.filter((t) => t.status === "COMPLETE");
  const onTime = done.length ? done.filter((t) => t.actualEnd && t.plannedEnd && t.actualEnd <= t.plannedEnd).length / done.length : null;
  const throughput = tasks.length ? done.length / tasks.length : null;
  const acc = done
    .filter((t) => t.effortDays && booked.has(t.id))
    .map((t) => 1 - Math.min(1, Math.abs(booked.get(t.id)! - t.effortDays! * 8) / (t.effortDays! * 8)));
  const effortAccuracy = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : null;
  return { due: tasks.length, done: done.length, onTime, throughput, effortAccuracy };
}

export const productivityOf = (p: Parts) => productivityScore({ ...p, quality: null });

const mean = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const round = (x: number | null) => (x == null ? null : Math.round(x));

export type MemberScore = { userId: string; due: number; done: number; productivity: number | null; discipline: number | null };
export type TeamScore = Parts & {
  method: RollupMethod;
  due: number;
  done: number;
  productivity: number | null;
  discipline: number | null;
  members: MemberScore[];
};

/**
 * One team figure. TASKS (default): the team's tasks are pooled, so each task counts once (10 tasks across 3 engineers
 * = the lead's 10 tasks). PEOPLE: each member is scored on their own tasks in the team and the scores are averaged,
 * so each person counts once. A task with several people counts for each of them in PEOPLE.
 * Discipline is personal (attendance, timesheets, leave), so the team's is always the average of its members'.
 */
export function rollUp(method: RollupMethod, tasks: RTask[], booked: Map<string, number>, discipline: Map<string, number | null>): TeamScore {
  const ids = [...new Set(tasks.flatMap((t) => t.people))];
  const members: MemberScore[] = ids.map((userId) => {
    const p = taskParts(tasks.filter((t) => t.people.includes(userId)), booked);
    return { userId, due: p.due, done: p.done, productivity: productivityOf(p), discipline: discipline.get(userId) ?? null };
  });
  const pooled = taskParts(tasks, booked);
  const team =
    method === "PEOPLE"
      ? (() => {
          const per = ids.map((u) => taskParts(tasks.filter((t) => t.people.includes(u)), booked));
          const parts = { onTime: mean(per.map((p) => p.onTime)), throughput: mean(per.map((p) => p.throughput)), effortAccuracy: mean(per.map((p) => p.effortAccuracy)) };
          return { ...parts, productivity: round(mean(members.map((m) => m.productivity))) };
        })()
      : { onTime: pooled.onTime, throughput: pooled.throughput, effortAccuracy: pooled.effortAccuracy, productivity: productivityOf(pooled) };
  return {
    method, due: pooled.due, done: pooled.done, ...team,
    discipline: round(mean(members.map((m) => m.discipline))),
    members: members.sort((a, b) => b.due - a.due),
  };
}

/** Allocation of a team: people at 1% or more, their FTE (sum of % / 100) and their average %. */
export function allocSummary(pcts: number[]) {
  const on = pcts.filter((p) => p >= 1);
  const total = on.reduce((a, b) => a + b, 0);
  return { headcount: on.length, fte: Math.round(total) / 100, avgPct: on.length ? Math.round(total / on.length) : null };
}

/** Several team rows into one ("All My Teams", or a Portfolio over its programs): weighted by tasks due. */
export function combine(rows: { due: number; done: number; productivity: number | null; discipline: number | null }[]) {
  const w = (k: "productivity" | "discipline") => {
    const have = rows.filter((r) => r[k] != null && r.due > 0);
    const n = have.reduce((a, r) => a + r.due, 0);
    return n ? Math.round(have.reduce((a, r) => a + r[k]! * r.due, 0) / n) : round(mean(rows.map((r) => r[k])));
  };
  return { due: rows.reduce((a, r) => a + r.due, 0), done: rows.reduce((a, r) => a + r.done, 0), productivity: w("productivity"), discipline: w("discipline") };
}

/** A module and every sub-module under it (Module.parentId), for "lead includes sub-modules". */
export function withSubModules(roots: string[], modules: { id: string; parentId: string | null }[]): string[] {
  const out = new Set(roots);
  let grew = true;
  while (grew) {
    grew = false;
    for (const m of modules) if (m.parentId && out.has(m.parentId) && !out.has(m.id)) { out.add(m.id); grew = true; }
  }
  return [...out];
}
