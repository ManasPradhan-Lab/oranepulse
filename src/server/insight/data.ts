import "server-only";
// Read model for MyPulse, dashboards, P&L and reports. Every query is scoped by programScope(user) and the
// per-program role; money is attached only where canSeeMoney(roleIn(user, program)).
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { programScope, roleIn, canSeeMoney, canView, isCustomer } from "@/lib/permissions";
import { rollup, rag, type Rag } from "@/lib/progress";
import { pnl, plannedCurve, type Bill, nextBilling, marginRag } from "@/lib/insight/finance";

export const TASK_SELECT = {
  id: true, ref: true, title: true, kind: true, plannedStart: true, plannedEnd: true, pctComplete: true, status: true,
  moduleId: true, milestoneId: true, ownerId: true, coOwnerId: true, ownerName: true, side: true,
} as const;

const num = (d: unknown) => (d == null ? 0 : Number(d));

export async function loadPrograms(user: CurrentUser, opts: { code?: string } = {}) {
  const scope = programScope(user);
  const programs = await db.program.findMany({
    where: { ...(scope === "ALL" ? {} : { id: { in: scope } }), ...(opts.code ? { code: opts.code } : {}) },
    include: {
      portfolio: true, customer: true,
      streams: { include: { modules: { orderBy: { code: "asc" } } }, orderBy: { id: "asc" } },
      milestones: { orderBy: [{ due: "asc" }] },
      dependencies: { where: { status: "OPEN" } },
      risks: true,
    },
    orderBy: { number: "asc" },
  });
  const ids = programs.map((p) => p.id);
  const tasks = await db.task.findMany({ where: { module: { stream: { programId: { in: ids } } } }, select: { ...TASK_SELECT, module: { select: { stream: { select: { programId: true } } } } } });
  const moneyIds = programs.filter((p) => { const r = roleIn(user, p.id); return r && canSeeMoney(r); }).map((p) => p.id);
  const [bills, costs, fins, users] = await Promise.all([
    db.billingEvent.findMany({ where: { programId: { in: moneyIds } }, orderBy: { due: "asc" } }),
    db.costLine.findMany({ where: { programId: { in: moneyIds } }, orderBy: { month: "asc" } }),
    db.programFinance.findMany({ where: { programId: { in: moneyIds } } }),
    db.user.findMany({ where: { memberships: { some: { programId: { in: ids }, role: "PROGRAM_MGR" } } }, select: { name: true, memberships: { select: { programId: true, role: true } } } }),
  ]);

  return programs.map((p) => {
    const role = roleIn(user, p.id) as Role;
    const asOf = p.reportDate ?? new Date();
    const R = (a: number, e: number): Rag => rag(a, e, p.ragGreen, p.ragAmber);
    const T = tasks.filter((t) => t.module.stream.programId === p.id);
    const all = rollup(T, asOf);
    const modules = p.streams.flatMap((s) => s.modules.map((m) => {
      const mt = T.filter((t) => t.moduleId === m.id);
      const r = rollup(mt, asOf);
      return { ...m, streamName: s.name, r, rag: R(r.actual, r.expected), tasks: mt };
    }));
    const streams = p.streams.map((s) => {
      const r = rollup(T.filter((t) => s.modules.some((m) => m.id === t.moduleId)), asOf);
      return { id: s.id, name: s.name, weightPct: s.weightPct, r, rag: R(r.actual, r.expected) };
    });
    const milestones = p.milestones.map((m) => {
      const mt = T.filter((t) => t.milestoneId === m.id);
      const r = rollup(mt, asOf);
      return { ...m, r, rag: mt.length ? R(r.actual, r.expected) : ("N" as Rag), taskCount: mt.length };
    });
    const pm = users.find((u) => u.memberships.some((x) => x.programId === p.id && x.role === "PROGRAM_MGR"))?.name ?? null;

    let fin = null as null | ReturnType<typeof finance>;
    if (moneyIds.includes(p.id)) fin = finance();
    function finance() {
      const msRag = new Map(milestones.map((m) => [m.id, m.rag]));
      const B: (Bill & { invoicedOn: Date | null; paidOn: Date | null; milestoneId: string | null; invoiceNo: string | null })[] = bills
        .filter((b) => b.programId === p.id)
        .map((b) => ({ id: b.id, programId: b.programId, label: b.label, due: b.due, amount: num(b.amount), status: b.status, milestoneId: b.milestoneId, milestoneRag: b.milestoneId ? msRag.get(b.milestoneId) ?? null : null, invoicedOn: b.invoicedOn, paidOn: b.paidOn, invoiceNo: b.invoiceNo }));
      const C = costs.filter((c) => c.programId === p.id).map((c) => ({ id: c.id, month: c.month, category: c.category, label: c.label, amount: num(c.amount) }));
      const f = fins.find((x) => x.programId === p.id);
      const contractValue = num(p.contractValue);
      const actualCost = C.filter((c) => c.month <= asOf).reduce((s, c) => s + c.amount, 0);
      const budget = f?.budgetCost != null ? num(f.budgetCost) : null;
      // AMS earns its fee by time, not by plan tasks: earned % = fees falling due so far / contract value.
      const earnedPct = p.type === "AMS" && contractValue > 0 ? Math.min(1, B.filter((b) => b.due <= asOf).reduce((s, b) => s + b.amount, 0) / contractValue) : all.actual;
      const x = pnl({ contractValue, actualPct: earnedPct, actualCost, budgetCost: budget });
      const billed = B.filter((b) => b.status !== "PLANNED").reduce((s, b) => s + b.amount, 0);
      const paid = B.filter((b) => b.status === "PAID").reduce((s, b) => s + b.amount, 0);
      const target = f?.targetMarginPct ?? 25;
      return { ...x, earnedPct, contractValue, actualCost, budget, billed, paid, receivable: billed - paid, unbilledEv: Math.max(0, x.ev - billed), bills: B, costs: C, target, marginRag: marginRag(x.marginPct, target), next: nextBilling(B), currency: p.currency };
    }

    return {
      p, role, money: !!fin, asOf, r: all, rag: R(all.actual, all.expected), streams, modules, milestones, tasks: T, pm,
      openDeps: p.dependencies, openRisks: p.risks.filter((r) => !/closed/i.test(r.status)),
      fin, canPlan: canView(role, "PLAN"), customer: isCustomer(role),
    };
  });
}
export type ProgramStat = Awaited<ReturnType<typeof loadPrograms>>[number];

export function plannedSeries(stat: ProgramStat, dates: Date[]) {
  return plannedCurve(stat.tasks, dates);
}

export async function snapshots(programId: string) {
  return db.progressSnapshot.findMany({ where: { programId }, orderBy: { asOf: "asc" } });
}

export async function snapshotsFor(programIds: string[]) {
  return db.progressSnapshot.findMany({ where: { programId: { in: programIds } }, orderBy: { asOf: "asc" } });
}

/** P&L is shown to roles that see money and the PNL area in that program (never customers). */
export function canViewPnl(user: CurrentUser, programId: string) {
  const r = roleIn(user, programId);
  return !!r && !isCustomer(r) && canSeeMoney(r) && canView(r, "PNL");
}
