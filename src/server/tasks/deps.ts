import "server-only";
// Server side of task dependencies: the auto-complete cascade (used by the task page and the grid save) and
// the "why is it waiting" lookups. Rules: src/lib/taskDeps-pure.ts.
import type { Prisma } from "@prisma/client";
import { autoCompleteChain } from "@/lib/taskDeps-pure";

type Tx = Prisma.TransactionClient;
export type AutoLog = { taskId: string; ref: string | null; summary: string };

const today = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");

/** Customer (or other) dependencies still open on these tasks: via Dependency.taskId or the DependencyTask link. */
export async function openCustomerDeps(tx: Tx, taskIds: string[]) {
  if (!taskIds.length) return new Set<string>();
  const rows = await tx.dependency.findMany({
    where: { status: { not: "CLOSED" }, OR: [{ taskId: { in: taskIds } }, { tasks: { some: { taskId: { in: taskIds } } } }] },
    select: { taskId: true, tasks: { select: { taskId: true } } },
  });
  const s = new Set<string>();
  for (const r of rows) { if (r.taskId) s.add(r.taskId); for (const t of r.tasks) s.add(t.taskId); }
  return s;
}

/**
 * After `completedIds` reached Complete, complete every task that waits on them with auto-complete and has
 * nothing else open; follows chains. Writes the tasks and returns Project Log lines for the caller to record.
 */
export async function cascadeAutoComplete(tx: Tx, completedIds: string[]): Promise<AutoLog[]> {
  if (!completedIds.length) return [];
  // Load the dependency graph around the completed tasks, a few hops deep (chains are short in practice).
  const edges: { taskId: string; blockerId: string; autoComplete: boolean }[] = [];
  const seen = new Set<string>();
  let frontier = completedIds;
  for (let hop = 0; frontier.length && hop < 20; hop++) {
    frontier.forEach((id) => seen.add(id));
    const out = await tx.taskDependency.findMany({ where: { blockerId: { in: frontier } }, select: { taskId: true, blockerId: true, autoComplete: true } });
    const waiting = [...new Set(out.filter((e) => e.autoComplete).map((e) => e.taskId))];
    const all = waiting.length ? await tx.taskDependency.findMany({ where: { taskId: { in: waiting } }, select: { taskId: true, blockerId: true, autoComplete: true } }) : [];
    for (const e of [...out, ...all]) if (!edges.some((x) => x.taskId === e.taskId && x.blockerId === e.blockerId)) edges.push(e);
    frontier = waiting.filter((id) => !seen.has(id));
  }
  if (!edges.some((e) => e.autoComplete)) return [];
  const ids = [...new Set(edges.flatMap((e) => [e.taskId, e.blockerId]))];
  const tasks = await tx.task.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true, title: true, status: true, actualEnd: true, actualStart: true } });
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const done = new Set(completedIds);
  const open = await openCustomerDeps(tx, ids);
  const chain = autoCompleteChain(completedIds, edges, (id) => done.has(id) || byId.get(id)?.status === "COMPLETE", (id) => open.has(id));
  const logs: AutoLog[] = [];
  for (const c of chain) {
    const t = byId.get(c.taskId)!;
    const end = t.actualEnd ?? today();
    await tx.task.update({ where: { id: t.id }, data: { status: "COMPLETE", pctComplete: 1, actualEnd: end, actualStart: t.actualStart ?? end } });
    const b = byId.get(c.because);
    logs.push({ taskId: t.id, ref: t.ref, summary: `auto-completed ${t.ref ?? `"${t.title.slice(0, 40)}"`} because ${b?.ref ?? "its blocker"} completed` });
  }
  return logs;
}
