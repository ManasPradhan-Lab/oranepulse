import "server-only";
// The cross-program task list behind /tasks and its Excel export (same filters, same rows).
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canView, programScope, roleIn } from "@/lib/permissions";
import { assignedTo } from "@/lib/assignees";
import { tagKey } from "@/lib/tags";
import { isoDate } from "@/lib/dates";

export type SP = { view?: string; program?: string; when?: string; q?: string; take?: string; tag?: string };
export const WHEN: Record<string, string> = { open: "Open", late: "Late", week: "Due This Week", waiting: "Waiting on Something", done: "Complete", all: "Any" };
const todayUtc = () => new Date(isoDate(new Date()) + "T00:00:00Z");

export async function taskList(user: CurrentUser, sp: SP, maxTake = 2000) {
  const view = sp.view === "all" ? "all" : "mine";
  const when = sp.when && WHEN[sp.when] ? sp.when : "open";
  const take = Math.min(maxTake, Math.max(100, Number(sp.take) || 200));
  const q = (sp.q ?? "").trim().slice(0, 80);
  // Tags (Manas 19 Dec): ?tag= is one exact tag; a search box text also matches tag names, and "#x" matches tags only.
  const tag = (sp.tag ?? "").trim().slice(0, 80);
  const qTag = q.startsWith("#") ? q.slice(1).trim() : null;
  const tagLike = (t: string): Prisma.TaskWhereInput => ({ tags: { some: { tag: { label: { contains: t, mode: "insensitive" } } } } });
  const scope = programScope(user);
  const programs = (await db.program.findMany({ where: scope === "ALL" ? { closedAt: null } : { id: { in: scope }, closedAt: null }, orderBy: { number: "asc" }, select: { id: true, code: true, number: true, name: true } }))
    .filter((p) => { const r = roleIn(user, p.id); return r && canView(r, "PLAN"); });
  const ids = sp.program && programs.some((p) => p.code === sp.program) ? programs.filter((p) => p.code === sp.program).map((p) => p.id) : programs.map((p) => p.id);
  const today = todayUtc();
  const week = new Date(today.getTime() + 7 * 864e5);
  const whenWhere: Prisma.TaskWhereInput =
    when === "open" ? { status: { not: "COMPLETE" } }
    : when === "late" ? { status: { not: "COMPLETE" }, plannedEnd: { lt: today } }
    : when === "week" ? { status: { not: "COMPLETE" }, plannedEnd: { gte: today, lt: week } }
    : when === "waiting" ? { status: { not: "COMPLETE" }, OR: [{ waitsOn: { some: { blocker: { status: { not: "COMPLETE" } } } } }, { depLinks: { some: { dependency: { status: { not: "CLOSED" } } } } }, { dependencies: { some: { status: { not: "CLOSED" } } } }] }
    : when === "done" ? { status: "COMPLETE" } : {};
  const where: Prisma.TaskWhereInput = {
    kind: "TASK", module: { stream: { programId: { in: ids } } },
    AND: [whenWhere, view === "mine" ? assignedTo(user.id) : {},
      qTag !== null ? (qTag ? tagLike(qTag) : {}) : q ? { OR: [{ ref: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }, { ownerName: { contains: q, mode: "insensitive" } }, tagLike(q)] } : {},
      tag ? { tags: { some: { tag: { key: tagKey(tag) } } } } : {}],
  };
  const [rows, total] = await Promise.all([
    db.task.findMany({
      where, take, orderBy: [{ plannedEnd: { sort: "asc", nulls: "last" } }, { ref: "asc" }],
      select: {
        id: true, ref: true, title: true, status: true, pctComplete: true, plannedEnd: true, ownerName: true, owner: { select: { name: true } },
        module: { select: { code: true, stream: { select: { program: { select: { code: true, number: true } } } } } }, milestone: { select: { code: true } },
        assignees: { select: { user: { select: { name: true } } } },
        tags: { select: { tag: { select: { label: true } } }, orderBy: { tag: { label: "asc" } } },
        _count: { select: { waitsOn: { where: { blocker: { status: { not: "COMPLETE" } } } } } },
      },
    }),
    db.task.count({ where }),
  ]);
  return { view, when, take, q, tag, programs, rows, total, today };
}
export type TaskListRow = Awaited<ReturnType<typeof taskList>>["rows"][number];
