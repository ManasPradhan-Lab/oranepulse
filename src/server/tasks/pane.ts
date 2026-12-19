"use server";
// Task details pane in the Plan Grid (Manas, 19 Dec: "Shift+Enter opens it in a pane from the right", like Asana).
// Same content as the task page: blockers first, then what it holds up, links, description and the rest.
// Grid fields (title, dates, status, %, owner, milestone) are edited in the pane through the grid's own
// auto-save, so this file only reads, and saves the description.
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canOpenProgram, canEditItem, roleIn, isCustomer } from "@/lib/permissions";
import { formatDate, isoDate } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { isOnTask } from "@/lib/assignees";
import { tagOptions, tagsOf } from "@/server/tags/data";
import type { CustDep, DepRow, LinkRow, Place } from "@/components/tasks/Relations";
import type { TagChip } from "@/lib/tags";

export type TaskPaneData = {
  id: string; ref: string | null; title: string; kind: string; status: string; editable: boolean; canTag: boolean;
  programCode: string; stream: string; module: string; milestone: string | null; parent: { id: string; title: string; ref: string | null } | null;
  owner: string | null; coOwner: string | null; assignees: string[]; side: string; effortDays: number | null; activity: string | null;
  detail: string; frd: { code: string; title: string } | null; gaps: { code: string; title: string }[];
  children: { id: string; ref: string | null; title: string; status: string; pct: number }[];
  waitsOn: DepRow[]; blocks: DepRow[]; customer: CustDep[]; links: LinkRow[]; places: Place[]; autoDefault: boolean;
  tags: TagChip[]; allTags: string[];
  files: { id: string; title: string; fileName: string; versionId: string | null; version: number; uploadedAt: string }[];
};

export async function getTaskPane(id: string): Promise<TaskPaneData | null> {
  const user = await requireUser();
  const other = { select: { id: true, ref: true, title: true, status: true, ownerName: true, plannedEnd: true, owner: { select: { name: true } } } } as const;
  const t = await db.task.findUnique({
    where: { id },
    include: {
      module: { include: { stream: { include: { program: true } } } }, milestone: true, parent: { select: { id: true, title: true, ref: true } },
      owner: { select: { name: true } }, coOwner: { select: { name: true } }, frd: { select: { ref: true, title: true } },
      children: { orderBy: { sortOrder: "asc" }, select: { id: true, ref: true, title: true, status: true, pctComplete: true } },
      gaps: { include: { gap: { select: { gapCode: true, title: true } } } }, assignees: { include: { user: { select: { name: true } } } },
      waitsOn: { include: { blocker: other }, orderBy: { createdAt: "asc" } }, blocks: { include: { task: other }, orderBy: { createdAt: "asc" } }, links: true,
    },
  });
  if (!t) return null;
  const p = t.module.stream.program;
  if (!canOpenProgram(user, p.id)) return null;
  const role = roleIn(user, p.id);
  const editable = t.kind !== "SECTION" && !!role && canEditItem(role, "PLAN", isOnTask(t, user.id));
  const today = isoDate(new Date());
  const [customerDeps, modules, milestones, autoDefault, tagMap, allTags, custTag, docs] = await Promise.all([
    db.dependency.findMany({ where: { status: { not: "CLOSED" }, OR: [{ taskId: t.id }, { tasks: { some: { taskId: t.id } } }] }, orderBy: { neededBy: "asc" } }),
    db.module.findMany({ where: { stream: { programId: p.id } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    db.milestone.findMany({ where: { programId: p.id }, select: { id: true, code: true, name: true }, orderBy: [{ due: "asc" }, { code: "asc" }] }),
    getSetting(p.id, "tasks.autoCompleteDefault"),
    tagsOf("TASK", [t.id]), tagOptions(), getSetting(p.id, "tags.customersCanTag"),
    db.document.findMany({
      where: { programId: p.id, linkedType: "TASK", linkedId: t.id }, orderBy: { createdAt: "desc" },
      select: { id: true, title: true, currentVersion: true, versions: { orderBy: { version: "desc" }, take: 1, select: { id: true, fileName: true, uploadedAt: true } } },
    }),
  ]);
  type O = { id: string; ref: string | null; title: string; status: string; ownerName: string | null; plannedEnd: Date | null; owner: { name: string } | null };
  const dep = (x: { id: string; autoComplete: boolean }, o: O): DepRow => ({
    id: x.id, auto: x.autoComplete,
    other: { id: o.id, ref: o.ref, title: o.title, status: o.status, owner: o.owner?.name ?? o.ownerName, plannedEnd: o.plannedEnd ? formatDate(o.plannedEnd) : null, late: !!o.plannedEnd && isoDate(o.plannedEnd) < today },
  });
  const modLabel = new Map(modules.map((m) => [m.id, `${m.code} · ${m.name}`]));
  const msLabel = new Map(milestones.map((m) => [m.id, `${m.code} · ${m.name}`]));
  const linked = new Set(t.links.map((l) => `${l.placeType}:${l.placeId}`));
  return {
    id: t.id, ref: t.ref, title: t.title, kind: t.kind, status: t.status, editable,
    canTag: t.kind !== "SECTION" && !!role && (!isCustomer(role) || custTag),
    programCode: p.code, stream: t.module.stream.name, module: `${t.module.code} · ${t.module.name}`,
    milestone: t.milestone ? `${t.milestone.code} · ${t.milestone.name}` : null, parent: t.parent,
    owner: t.owner?.name ?? t.ownerName, coOwner: t.coOwner?.name ?? null, assignees: t.assignees.map((a) => a.user.name),
    side: t.side === "INTERNAL" ? "Internal" : t.side === "CUSTOMER" ? "Customer" : String(t.side ?? ""), effortDays: t.effortDays, activity: t.activityCode,
    detail: t.detail ?? "", frd: t.frd ? { code: t.frd.ref ?? t.frd.title, title: t.frd.title } : null,
    gaps: t.gaps.map((g) => ({ code: g.gap.gapCode, title: g.gap.title })),
    children: t.children.map((c) => ({ id: c.id, ref: c.ref, title: c.title, status: c.status, pct: c.pctComplete })),
    waitsOn: t.waitsOn.map((x) => dep(x, x.blocker)).sort((a, b) => Number(a.other.status === "COMPLETE") - Number(b.other.status === "COMPLETE")),
    blocks: t.blocks.map((x) => dep(x, x.task)),
    customer: customerDeps.map((c) => ({
      id: c.id, ref: c.ref, description: c.description, owner: c.customerOwner ?? c.owner, neededBy: c.neededBy ? formatDate(c.neededBy) : null,
      late: !!c.neededBy && isoDate(c.neededBy) < today, href: `/programs/${p.code}/dependencies/${encodeURIComponent(c.id)}`,
    })),
    links: t.links.filter((l) => l.placeType === "MODULE" || l.placeType === "MILESTONE").map((l) => ({
      type: l.placeType as "MODULE" | "MILESTONE", id: l.placeId, label: (l.placeType === "MODULE" ? modLabel : msLabel).get(l.placeId) ?? l.placeId,
    })),
    places: [
      ...modules.filter((m) => m.id !== t.moduleId && !linked.has(`MODULE:${m.id}`)).map((m) => ({ type: "MODULE" as const, id: m.id, label: modLabel.get(m.id)! })),
      ...milestones.filter((m) => m.id !== t.milestoneId && !linked.has(`MILESTONE:${m.id}`)).map((m) => ({ type: "MILESTONE" as const, id: m.id, label: msLabel.get(m.id)! })),
    ],
    autoDefault, tags: tagMap.get(t.id) ?? [], allTags,
    files: docs.map((x) => ({ id: x.id, title: x.title, fileName: x.versions[0]?.fileName ?? x.title, versionId: x.versions[0]?.id ?? null, version: x.currentVersion, uploadedAt: x.versions[0] ? formatDate(x.versions[0].uploadedAt) : "" })),
  };
}

/** Save the task's description from the pane. Same rights as editing the task. */
export async function saveTaskDetail(id: string, detail: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const text = z.string().max(20000).parse(detail).trim();
  const t = await db.task.findUnique({ where: { id }, include: { module: { include: { stream: true } }, assignees: { select: { userId: true } } } });
  if (!t) return { ok: false, error: "Task not found." };
  const role = roleIn(user, t.module.stream.programId);
  if (t.kind === "SECTION" || !role || !canEditItem(role, "PLAN", isOnTask(t, user.id))) return { ok: false, error: "You can't edit this task." };
  if ((t.detail ?? "") === text) return { ok: true };
  await db.task.update({ where: { id }, data: { detail: text || null } });
  await audit("TASK_UPDATED", {
    userId: user.id, entity: "Task", entityId: t.id, programId: t.module.stream.programId, ref: t.ref,
    summary: `changed ${t.ref ?? "a task"}: description`,
  });
  return { ok: true };
}
