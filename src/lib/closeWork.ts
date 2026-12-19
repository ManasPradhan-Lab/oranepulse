// Closing a program closes out its open work (Manas 19 Dec: "When we close the program, all the tasks will be paused
// or closed"). Open tasks become On Hold (Paused, the default) or Complete (Closed), per the program setting
// program.closeTasks. Open meeting actions are marked done, open dependencies Closed and open tickets Closed, so the
// closed program never again asks for a replacement or shows as someone's open work.
// No "server-only" import: scripts/close-work-in-closed-programs.ts uses the same code against the live database.
import type { Prisma, PrismaClient, TaskStatus } from "@prisma/client";

export type CloseTasksMode = "PAUSE" | "CLOSE";
export const CLOSE_TASKS_KEY = "program.closeTasks";
export const CLOSE_TASKS_DEFAULT: CloseTasksMode = "PAUSE";
export const closeTasksMode = (v: unknown): CloseTasksMode => (v === "CLOSE" ? "CLOSE" : "PAUSE");

/** The task change for a close: null when the task is already finished (or already paused, when pausing). */
export function closeTaskChange(mode: CloseTasksMode, t: { status: TaskStatus; actualStart: Date | null; actualEnd: Date | null }, now: Date): Prisma.TaskUncheckedUpdateInput | null {
  if (t.status === "COMPLETE") return null;
  if (mode === "PAUSE") return t.status === "ON_HOLD" ? null : { status: "ON_HOLD" };
  // Closed, not done: % complete is left as it was, so progress stays truthful.
  return { status: "COMPLETE", actualEnd: t.actualEnd ?? now };
}

/** Ticket statuses that are already finished (same list as src/server/ams/tickets.ts OPEN). */
export const TICKET_DONE = ["RESOLVED", "CLOSED", "CONVERTED_TO_CR"];

type Client = PrismaClient | Prisma.TransactionClient;
export type CloseWorkChange = { kind: "TASK" | "ACTION" | "DEPENDENCY" | "TICKET"; id: string; ref: string | null; from: string; to: string };
export type CloseWorkResult = { mode: CloseTasksMode; changes: CloseWorkChange[]; counts: { tasks: number; actions: number; dependencies: number; tickets: number } };

/** What closing the program does to its open work. Read-only. */
export async function planCloseWork(c: Client, programId: string, mode: CloseTasksMode, now = new Date()): Promise<CloseWorkResult> {
  const changes: CloseWorkChange[] = [];
  const tasks = await c.task.findMany({
    where: { module: { stream: { programId } }, status: { not: "COMPLETE" } },
    select: { id: true, ref: true, status: true, actualStart: true, actualEnd: true }, orderBy: { ref: "asc" },
  });
  for (const t of tasks) {
    const d = closeTaskChange(mode, t, now);
    if (d) changes.push({ kind: "TASK", id: t.id, ref: t.ref, from: t.status, to: String(d.status) });
  }
  for (const a of await c.meetingAction.findMany({ where: { done: false, meeting: { programId } }, select: { id: true, title: true } }))
    changes.push({ kind: "ACTION", id: a.id, ref: a.title.slice(0, 80), from: "OPEN", to: "DONE" });
  for (const d of await c.dependency.findMany({ where: { programId, status: "OPEN" }, select: { id: true, ref: true } }))
    changes.push({ kind: "DEPENDENCY", id: d.id, ref: d.ref, from: "OPEN", to: "CLOSED" });
  for (const t of await c.ticket.findMany({ where: { programId, status: { notIn: TICKET_DONE } }, select: { id: true, ref: true, status: true } }))
    changes.push({ kind: "TICKET", id: t.id, ref: t.ref, from: t.status, to: "CLOSED" });
  const n = (k: CloseWorkChange["kind"]) => changes.filter((x) => x.kind === k).length;
  return { mode, changes, counts: { tasks: n("TASK"), actions: n("ACTION"), dependencies: n("DEPENDENCY"), tickets: n("TICKET") } };
}

/**
 * Applies the plan. Each update only matches a record still in the state that was read, so running it twice, or
 * after someone edited a record, never undoes anything. Returns what actually changed.
 */
export async function applyCloseWork(c: Client, plan: CloseWorkResult, now = new Date()): Promise<CloseWorkResult> {
  const done: CloseWorkChange[] = [];
  for (const x of plan.changes) {
    let n = 0;
    if (x.kind === "TASK") {
      const data: Prisma.TaskUncheckedUpdateManyInput = x.to === "ON_HOLD" ? { status: "ON_HOLD" } : { status: "COMPLETE" };
      n = (await c.task.updateMany({ where: { id: x.id, status: x.from as TaskStatus }, data })).count;
      if (n && x.to === "COMPLETE") await c.task.updateMany({ where: { id: x.id, actualEnd: null }, data: { actualEnd: now } });
    } else if (x.kind === "ACTION") n = (await c.meetingAction.updateMany({ where: { id: x.id, done: false }, data: { done: true } })).count;
    else if (x.kind === "DEPENDENCY") n = (await c.dependency.updateMany({ where: { id: x.id, status: "OPEN" }, data: { status: "CLOSED", closedOn: now } })).count;
    else n = (await c.ticket.updateMany({ where: { id: x.id, status: x.from }, data: { status: "CLOSED", closedAt: now } })).count;
    if (n) done.push(x);
  }
  const k = (kind: CloseWorkChange["kind"]) => done.filter((x) => x.kind === kind).length;
  return { mode: plan.mode, changes: done, counts: { tasks: k("TASK"), actions: k("ACTION"), dependencies: k("DEPENDENCY"), tickets: k("TICKET") } };
}

/** "120 tasks paused, 3 meeting actions closed, 1 dependency closed" */
export function closeWorkLine(r: Pick<CloseWorkResult, "mode" | "counts">): string {
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    r.counts.tasks ? `${s(r.counts.tasks, "task", "tasks")} ${r.mode === "CLOSE" ? "closed" : "paused (On Hold)"}` : "",
    r.counts.actions ? `${s(r.counts.actions, "meeting action", "meeting actions")} closed` : "",
    r.counts.dependencies ? `${s(r.counts.dependencies, "dependency", "dependencies")} closed` : "",
    r.counts.tickets ? `${s(r.counts.tickets, "ticket", "tickets")} closed` : "",
  ].filter(Boolean);
  return parts.join(", ") || "no open work";
}
