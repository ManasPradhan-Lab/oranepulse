import "server-only";
import { db } from "@/lib/db";
import { isoDate } from "@/lib/dates";
import { splitOwners } from "@/lib/assignees";
import { cfKey, treeOrder, type GridRow } from "@/lib/grid";

/** Every task of a program as grid rows in sheet order, plus the lookups the grid needs. */
export async function gridData(programId: string) {
  const customFields = await db.customField.findMany({ where: { programId }, orderBy: { slot: "asc" }, select: { slot: true, label: true, type: true } });
  const streams = await db.stream.findMany({
    where: { programId }, orderBy: [{ weightPct: "desc" }, { name: "asc" }],
    include: { modules: { orderBy: { code: "asc" }, include: { tasks: { include: { links: { where: { placeType: "MODULE" }, select: { placeId: true } }, waitsOn: { select: { blocker: { select: { status: true } } } }, depLinks: { select: { dependency: { select: { status: true } } } }, dependencies: { select: { status: true } }, gaps: { include: { gap: { select: { gapCode: true } } } }, milestone: { select: { code: true } }, owner: { select: { name: true } } } } } } },
  });
  const moduleOrder = streams.flatMap((s) => s.modules.map((m) => m.id));
  const d = (x: Date | null) => (x ? isoDate(x) : null);
  const rows: GridRow[] = streams.flatMap((s) => s.modules.flatMap((m) => m.tasks.map((t) => ({
    id: t.id, ref: t.ref, kind: t.kind === "SECTION" ? "SECTION" : "TASK", parentId: t.parentId, depth: t.depth,
    streamId: s.id, moduleId: m.id, moduleCode: m.code, title: t.title,
    owner: splitOwners(t.ownerName).length > 1 ? t.ownerName : t.owner?.name ?? t.ownerName ?? null, ownerId: t.ownerId, milestone: t.milestone?.code ?? null,
    plannedStart: d(t.plannedStart), plannedEnd: d(t.plannedEnd), actualStart: d(t.actualStart), actualEnd: d(t.actualEnd),
    pct: t.pctComplete, status: t.status, gaps: t.gaps.map((g) => g.gap.gapCode).join(", "), sortOrder: t.sortOrder,
    waiting: t.waitsOn.filter((w) => w.blocker.status !== "COMPLETE").length + t.depLinks.filter((x) => x.dependency.status !== "CLOSED").length + t.dependencies.filter((x) => x.status !== "CLOSED").length,
    linkedTo: t.links.length ? t.links.map((l) => l.placeId) : undefined,
    ...Object.fromEntries(customFields.map((f) => [cfKey(f.slot), customValue(t.custom, f.slot)])),
  } as GridRow))));
  const milestones = await db.milestone.findMany({ where: { programId }, orderBy: [{ due: "asc" }, { code: "asc" }], select: { id: true, code: true, name: true, due: true, streamId: true, moduleId: true } });
  const people = await db.user.findMany({ where: { active: true, memberships: { some: { programId } } }, select: { name: true }, orderBy: { name: "asc" } });
  const resources = await db.resource.findMany({ select: { name: true }, orderBy: { name: "asc" } }).catch(() => [] as { name: string }[]);
  return {
    rows: treeOrder(rows, moduleOrder),
    streams: streams.map((s) => ({ id: s.id, name: s.name, modules: s.modules.map((m) => ({ id: m.id, code: m.code, name: m.name })) })),
    milestones: milestones.map((m) => ({ ...m, due: m.due ? isoDate(m.due) : null })),
    customFields,
    people: [...new Set([...people.map((p) => p.name), ...resources.map((r) => r.name)])].sort(),
  };
}
export type GridData = Awaited<ReturnType<typeof gridData>>;

/** Task.custom is JSON keyed by slot ("1".."10"); values are kept as text. */
export function customValue(custom: unknown, slot: number): string | null {
  if (!custom || typeof custom !== "object") return null;
  const v = (custom as Record<string, unknown>)[String(slot)];
  return v == null || v === "" ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
}
