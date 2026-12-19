import "server-only";
// Read model for MyPulse, dashboards, P&L and reports. Every query is scoped by programScope(user) and the
// per-program role; money is attached only where canSeeMoney(roleIn(user, program)).
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { settingDef, coerce } from "@/lib/settings";
import type { CurrentUser } from "@/lib/auth";
import { programScope, roleIn, canSeeMoney, canView, isCustomer } from "@/lib/permissions";
import { rollup, rag, type Rag } from "@/lib/progress";
import { monthlyCost } from "@/lib/people";
import { pnl, plannedCurve, type Bill, nextBilling, marginRag, overheadLines, projectOverheadLines, standardPerEmployee, STANDARD_COMPANY_OVERHEAD_PCT, type OverheadSettings } from "@/lib/insight/finance";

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
  // Project-level General Management: their salary x allocation is the program's overhead (Manas, 19 Dec).
  const gmStaff = await db.allocation.findMany({ where: { programId: { in: moneyIds }, pct: { gt: 0 }, resource: { generalManagement: true, gmLevel: "PROJECT" } }, select: { programId: true, pct: true, resource: { select: { compType: true, compAmount: true } } } });
  const [bills, costs, fins, users, allocs, fset] = await Promise.all([
    db.billingEvent.findMany({ where: { programId: { in: moneyIds } }, orderBy: { due: "asc" } }),
    db.costLine.findMany({ where: { programId: { in: moneyIds } }, orderBy: { month: "asc" } }),
    db.programFinance.findMany({ where: { programId: { in: ids } } }),
    db.user.findMany({ where: { memberships: { some: { programId: { in: ids }, role: "PROGRAM_MGR" } } }, select: { name: true, memberships: { select: { programId: true, role: true } } } }),
    db.allocation.groupBy({ by: ["programId"], where: { programId: { in: moneyIds } }, _sum: { pct: true } }),
    db.programSetting.findMany({ where: { programId: { in: ids }, key: { startsWith: "finance." } } }),
  ]);
  /** A finance setting of a program (Program Settings, module Finance), else its registry default. */
  const fs = (programId: string, key: string) => {
    const def = settingDef(key)!;
    const row = fset.find((r) => r.programId === programId && r.key === key);
    return (row ? coerce(def, row.value) : null) ?? def.default;
  };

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
      const f = fins.find((x) => x.programId === p.id);
      const direct = costs.filter((c) => c.programId === p.id).map((c) => ({ id: c.id, month: c.month, category: c.category, label: c.label, amount: num(c.amount), derived: false }));
      // Overheads come from the program's settings (standard when not set) and are added as derived monthly lines.
      const fte = (allocs.find((a) => a.programId === p.id)?._sum.pct ?? 0) / 100;
      const oh: OverheadSettings = {
        perEmployee: fs(p.id, "finance.overheadPerEmployee") != null ? Number(fs(p.id, "finance.overheadPerEmployee")) : standardPerEmployee(p.currency),
        mode: fs(p.id, "finance.companyOverheadMode") === "FIXED" ? "FIXED" : "PCT",
        pct: Number(fs(p.id, "finance.companyOverheadPct") ?? STANDARD_COMPANY_OVERHEAD_PCT),
        fixedMonthly: Number(fs(p.id, "finance.companyOverheadFixed") ?? 0),
      };
      const pStaff = gmStaff.filter((a) => a.programId === p.id).map((a) => ({ pct: a.pct, monthly: monthlyCost(a.resource.compType, a.resource.compAmount != null ? Number(a.resource.compAmount) : null) }));
      const derivedOh = fs(p.id, "finance.includeOverheads") === false ? [] : [...overheadLines(direct, fte, oh, asOf), ...projectOverheadLines(direct, pStaff, asOf)];
      const C = [...direct, ...derivedOh.map((o, i) => ({ id: `oh-${i}`, ...o, derived: true }))];
      const contractValue = num(p.contractValue);
      const actualCost = C.filter((c) => c.month <= asOf).reduce((s, c) => s + c.amount, 0);
      const budget = f?.budgetCost != null ? num(f.budgetCost) : null;
      // AMS earns its fee by time, not by plan tasks: earned % = fees falling due so far / contract value.
      const evSetting = String(fs(p.id, "finance.evMethod"));
      const evMethod = evSetting === "AUTO" ? (p.type === "AMS" ? "FEES_DUE" : "PROGRESS") : evSetting;
      const share = (v: number) => (contractValue > 0 ? Math.min(1, v / contractValue) : 0);
      const earnedPct = evMethod === "FEES_DUE" ? share(B.filter((b) => b.due <= asOf).reduce((s, b) => s + b.amount, 0))
        : evMethod === "BILLED" ? share(B.filter((b) => b.status !== "PLANNED").reduce((s, b) => s + b.amount, 0)) : all.actual;
      const x = pnl({ contractValue, actualPct: earnedPct, actualCost, budgetCost: budget, eacMethod: fs(p.id, "finance.eacMethod") === "LINEAR" ? "LINEAR" : "CPI" });
      const billed = B.filter((b) => b.status !== "PLANNED").reduce((s, b) => s + b.amount, 0);
      const paid = B.filter((b) => b.status === "PAID").reduce((s, b) => s + b.amount, 0);
      const target = f?.targetMarginPct ?? 25;
      return { ...x, earnedPct, evMethod, eacMethod: String(fs(p.id, "finance.eacMethod")), includeOverheads: fs(p.id, "finance.includeOverheads") !== false, fte, overhead: oh, perEmployeeIsStandard: fs(p.id, "finance.overheadPerEmployee") == null, directCost: direct.filter((c) => c.month <= asOf).reduce((a, c) => a + c.amount, 0), contractValue, actualCost, budget, billed, paid, receivable: billed - paid, unbilledEv: Math.max(0, x.ev - billed), bills: B, costs: C, target, marginRag: marginRag(x.marginPct, target), next: nextBilling(B), currency: p.currency };
    }

    return {
      p, role, money: !!fin, asOf, r: all, rag: R(all.actual, all.expected), streams, modules, milestones, tasks: T, pm,
      forecastWindowDays: Number(fs(p.id, "finance.forecastWindowDays") ?? 90),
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
