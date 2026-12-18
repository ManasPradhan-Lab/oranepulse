import "server-only";
// Ask Pulse retrieval with the permission filter applied in the queries, before ranking and before any model call:
// program scope + role matrix area per record type + customer rules (customers: only their programs, no risk
// register, no open items, customer meetings only). Records the user cannot open are never sent to the model;
// only the count of hidden matches is reported.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canView, isCustomer, roleIn, type Area } from "@/lib/permissions";
import { visibleMeetings } from "@/server/meetings/queries";
import { formatDate } from "@/lib/dates";
import { intent, rank, refsIn, tokens, type Doc } from "./rank";
import type { RecordType } from "./settings";

const ins = (t: string) => ({ contains: t, mode: "insensitive" as const });

export async function retrieve(user: CurrentUser, q: string, types: RecordType[], limit: number) {
  const programs = await db.program.findMany({ select: { id: true, code: true } });
  const allowed = (area: Area, internalOnly = false) => programs.filter((p) => { const r = roleIn(user, p.id); return !!r && canView(r, area) && !(internalOnly && isCustomer(r)); }).map((p) => p.id);
  const code = new Map(programs.map((p) => [p.id, p.code]));
  const ts = tokens(q).slice(0, 12);
  const refs = refsIn(q).map((r) => r.replace(/^(\D+-)/, "$1"));
  const it = intent(q);
  const now = new Date();
  const words = <T,>(fields: (t: string) => T[]) => (ts.length || refs.length ? [...ts.flatMap(fields), ...refs.flatMap((r) => fields(r.split("-").pop()!.replace(/^0+/, "")))] : []);
  const docs: Doc[] = [];
  let hidden = 0;

  if (types.includes("TASK")) {
    const ids = allowed("PLAN");
    const textWhere: Prisma.TaskWhereInput = { OR: words((t) => [{ title: ins(t) }, { ref: ins(t) }, { ownerName: ins(t) }]) };
    const intentWhere: Prisma.TaskWhereInput | null =
      it === "LATE" ? { status: { not: "COMPLETE" }, plannedEnd: { lt: now } } :
      it === "DUE_SOON" ? { status: { not: "COMPLETE" }, plannedEnd: { gte: now, lte: new Date(now.getTime() + 7 * 864e5) } } : null;
    const or = [...(textWhere.OR?.length ? [textWhere] : []), ...(intentWhere ? [intentWhere] : [])];
    if (or.length) {
      const base: Prisma.TaskWhereInput = { kind: "TASK", OR: or };
      const rows = await db.task.findMany({ where: { ...base, module: { stream: { programId: { in: ids } } } }, include: { module: { include: { stream: true } } }, orderBy: { plannedEnd: "asc" }, take: 300 });
      hidden += Math.max(0, (await db.task.count({ where: base })) - (await db.task.count({ where: { ...base, module: { stream: { programId: { in: ids } } } } })));
      for (const t of rows) {
        const late = t.status !== "COMPLETE" && t.plannedEnd && t.plannedEnd < now ? Math.round((now.getTime() - t.plannedEnd.getTime()) / 864e5) : 0;
        docs.push({ ref: t.ref ?? t.id, type: "Task", title: t.title, url: `/tasks/${t.id}`, program: code.get(t.module.stream.programId),
          text: `${t.module.code} · owner ${t.ownerName ?? "–"} · ${t.status.replace("_", " ").toLowerCase()} ${Math.round(t.pctComplete * 100)}% · due ${formatDate(t.plannedEnd) || "–"}${late ? ` · ${late} days late` : ""}`,
          boost: it === "LATE" ? Math.min(late / 10, 5) : it === "DUE_SOON" ? 2 : 0 });
      }
    }
  }
  if (types.includes("GAP")) {
    const ids = allowed("REQUIREMENTS");
    const or = words((t) => [{ title: ins(t) }, { gapCode: ins(t) }]);
    if (or.length) for (const g of await db.gap.findMany({ where: { OR: or, frd: { module: { stream: { programId: { in: ids } } } } }, include: { frd: { include: { module: { include: { stream: true } } } } }, take: 150 }))
      docs.push({ ref: g.gapCode, type: "Requirement", title: g.title, url: `/programs/${code.get(g.frd.module.stream.programId)}/${g.frd.module.code}`, program: code.get(g.frd.module.stream.programId), text: `${g.frd.module.code} · stage ${g.stage.replace(/_/g, " ").toLowerCase()} · due ${formatDate(g.due) || "–"}` });
  }
  if (types.includes("DEPENDENCY")) {
    const ids = allowed("DEPENDENCIES");
    const or: Prisma.DependencyWhereInput[] = [...words((t) => [{ description: ins(t) }, { ref: ins(t) }, { module: ins(t) }, { owner: ins(t) }]), ...(it === "BLOCKED" || it === "LATE" ? [{ status: "OPEN" }] : [])];
    if (or.length) {
      const base = { OR: or };
      for (const d of await db.dependency.findMany({ where: { ...base, programId: { in: ids } }, take: 200 })) {
        const overdue = d.status === "OPEN" && d.neededBy && d.neededBy < now;
        docs.push({ ref: d.ref ?? d.id, type: "Dependency", title: (d.description ?? "Dependency").slice(0, 140), url: `/programs/${code.get(d.programId)}`, program: code.get(d.programId),
          text: `${d.module ?? ""} · ${d.ownerSide ?? ""} owner ${d.customerOwner ?? d.owner ?? "–"} · ${d.status} · needed by ${formatDate(d.neededBy) || "–"}${overdue ? " · overdue" : ""}`,
          boost: it === "BLOCKED" && d.status === "OPEN" ? (d.ownerSide === "CUSTOMER" ? 8 : 4) : overdue && it === "LATE" ? 2 : 0 });
      }
      hidden += Math.max(0, (await db.dependency.count({ where: base })) - (await db.dependency.count({ where: { ...base, programId: { in: ids } } })));
    }
  }
  if (types.includes("RISK")) {
    const ids = allowed("PLAN", true);
    const or: Prisma.RiskWhereInput[] = [...words((t) => [{ title: ins(t) }, { ref: ins(t) }, { mitigation: ins(t) }]), ...(it === "RISK" ? [{ status: "Open" }] : [])];
    if (or.length) for (const r of await db.risk.findMany({ where: { OR: or, programId: { in: ids } }, take: 100 }))
      docs.push({ ref: r.ref ?? r.id, type: "Risk", title: r.title, url: `/programs/${code.get(r.programId)}`, program: code.get(r.programId), text: `${r.severity ?? ""} · ${r.status} · ${r.mitigation ?? ""}`.slice(0, 400), boost: it === "RISK" && /high/i.test(r.severity ?? "") ? 2 : it === "RISK" ? 1 : 0 });
  }
  if (types.includes("OPEN_ITEM")) {
    const ids = allowed("PLAN", true);
    const or = words((t) => [{ title: ins(t) }, { area: ins(t) }]);
    if (or.length) for (const o of await db.openItem.findMany({ where: { OR: or, programId: { in: ids } }, take: 100 }))
      docs.push({ ref: o.linkedGapCode ? `${o.linkedGapCode}` : o.id, type: "Open Item", title: o.title, url: `/programs/${code.get(o.programId)}`, program: code.get(o.programId), text: `${o.status} · owner ${o.owner ?? "–"} · ${o.impact ?? ""}`.slice(0, 300) });
  }
  if (types.includes("MEETING")) {
    for (const m of (await visibleMeetings(user)).slice(0, 300))
      docs.push({ ref: m.ref ?? `MTG-${m.id.slice(-6).toUpperCase()}`, type: "Meeting", title: m.title, url: `/meetings/${m.id}`, program: m.programId ? code.get(m.programId) : "General",
        text: `${formatDate(m.start)} · ${(m.notes ?? "").slice(0, 600)} · actions: ${m.actions.map((a) => `${a.title}${a.done ? " (done)" : ""}`).join("; ")}`, boost: it === "MEETING" ? 0.5 : 0 });
  }
  const top = rank(docs, q + (it === "LATE" ? " late" : ""), limit);
  return { docs: top, searched: docs.length, hidden, intent: it };
}
