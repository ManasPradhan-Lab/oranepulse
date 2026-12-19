// P&L and financial calculations (pure, unit-tested). Rules agreed with Manas (18 Dec, pulse-v1 dash.js / ceo.js):
// - Earned value (EV) = contract value x actual % complete.  Margin = EV - actual cost (shown in money and as % of EV).
// - Forecast: cost performance (CPI) = budgeted cost of the work done / actual cost; estimate at completion = budget / CPI.
//   Without a budget, EAC = actual cost / actual % (straight-line).
// - Revenue pipeline buckets: Received (paid), Invoiced (awaiting payment), Expected On Track, Expected At Risk
//   (the milestone the billing hangs on is amber or red, or the billing date is already past).
import { expectedPct, type Rag } from "../progress";

export type Money = number;

const DAY = 864e5;
export const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const monthEnd = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
export const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
export const daysBetween = (a: Date, b: Date) => Math.round((utcDay(b).getTime() - utcDay(a).getTime()) / DAY);

/** Month-end dates from the month of `from` to the month of `to`, inclusive. */
export function monthEnds(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) out.push(monthEnd(m));
  return out;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (d: Date) => `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;

/** Compact money: USD 1.25M, USD 840K. Indian currency uses Cr / L. */
export function fmtMoney(n: number | null | undefined, currency = "USD"): string {
  if (n == null || !isFinite(n)) return "–";
  const neg = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (currency === "INR") {
    if (a >= 1e7) return `${neg}₹${(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${neg}₹${(a / 1e5).toFixed(1)} L`;
    return `${neg}₹${Math.round(a).toLocaleString("en-IN")}`;
  }
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : `${currency} `;
  if (a >= 1e6) return `${neg}${sym}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${neg}${sym}${(a / 1e3).toFixed(0)}K`;
  return `${neg}${sym}${Math.round(a)}`;
}

type PlanTask = { kind: string; plannedStart: Date | null; plannedEnd: Date | null; pctComplete: number };

/** Duration-weighted planned % complete at each date (the baseline S-curve). */
export function plannedCurve(tasks: PlanTask[], dates: Date[]): number[] {
  const L = tasks.filter((t) => t.kind !== "SECTION" && t.plannedStart && t.plannedEnd);
  const w = L.map((t) => Math.max(1, (t.plannedEnd!.getTime() - t.plannedStart!.getTime()) / DAY));
  const W = w.reduce((a, b) => a + b, 0) || 1;
  return dates.map((d) => L.reduce((s, t, i) => s + w[i] * expectedPct(t, d), 0) / W);
}

export type Snapshot = { asOf: Date; actualPct: number; expectedPct: number };

/**
 * Actual progress per date: the last snapshot on or before each date, and today's value at the month that holds today.
 * Future months are null (no line drawn).
 */
export function actualCurve(dates: Date[], snaps: Snapshot[], today: Date, actualNow: number): (number | null)[] {
  const s = [...snaps].sort((a, b) => a.asOf.getTime() - b.asOf.getTime());
  return dates.map((d) => {
    if (monthStart(d) > today) return null;
    if (d >= today) return actualNow;
    const last = s.filter((x) => x.asOf <= d).pop();
    return last ? last.actualPct : null;
  });
}

/**
 * Forecast finish: carries today's actual forward at the pace of the last ~90 days of snapshots
 * (or the average pace since the first snapshot). Returns the projected % per date (null before today) and the finish date.
 */
export function progressForecast(dates: Date[], snaps: Snapshot[], today: Date, actualNow: number, windowDays = 90) {
  const s = [...snaps].filter((x) => x.asOf < today).sort((a, b) => a.asOf.getTime() - b.asOf.getTime());
  const ref = s.filter((x) => daysBetween(x.asOf, today) <= windowDays + 10)[0] ?? s[0];
  const days = ref ? Math.max(1, daysBetween(ref.asOf, today)) : 0;
  const pace = ref ? Math.max(0, (actualNow - ref.actualPct) / days) : 0; // fraction per day
  const finish = pace > 0 ? new Date(utcDay(today).getTime() + Math.ceil((1 - actualNow) / pace) * DAY) : null;
  const values = dates.map((d) => (monthStart(d) > today || d >= today ? Math.min(1, actualNow + pace * Math.max(0, daysBetween(today, d))) : null));
  return { values, pace, finish };
}

export type PnlInput = { contractValue: number; actualPct: number; actualCost: number; budgetCost?: number | null; eacMethod?: "CPI" | "LINEAR" };

export function pnl({ contractValue, actualPct, actualCost, budgetCost, eacMethod = "CPI" }: PnlInput) {
  const ev = contractValue * actualPct;
  const margin = ev - actualCost;
  const marginPct = ev > 0 ? margin / ev : 0;
  let eac: number | null = null;
  let cpi: number | null = null;
  if (eacMethod === "CPI" && budgetCost && budgetCost > 0) {
    const earnedCost = budgetCost * actualPct;
    cpi = actualCost > 0 ? earnedCost / actualCost : null;
    eac = cpi ? budgetCost / cpi : budgetCost;
  } else if (actualPct > 0) eac = actualCost / actualPct;
  const forecastMargin = eac != null && contractValue > 0 ? (contractValue - eac) / contractValue : null;
  return { ev, margin, marginPct, cpi, eac, forecastMargin };
}

/** Margin health against the program's target: green at or above target, amber above 0, red at or below 0. */
export function marginRag(marginPct: number, targetPct: number): Rag {
  return marginPct >= targetPct / 100 ? "G" : marginPct > 0 ? "A" : "R";
}

// ---------------------------------------------------------------- billing and revenue pipeline
export type BillStatus = "PLANNED" | "INVOICED" | "PAID";
export type Bill = { id: string; programId: string; label: string; due: Date; amount: number; status: string; milestoneRag?: Rag | null };
export type PipeKind = "RECEIVED" | "INVOICED" | "ON_TRACK" | "AT_RISK";

export const PIPE: Record<PipeKind, { label: string; color: string }> = {
  RECEIVED: { label: "Received", color: "var(--g)" },
  INVOICED: { label: "Invoiced, Awaiting Payment", color: "var(--link)" },
  ON_TRACK: { label: "Expected, On Track", color: "var(--c-light)" },
  AT_RISK: { label: "Expected, At Risk", color: "var(--a)" },
};

export function pipeKind(b: Bill, today: Date): PipeKind {
  if (b.status === "PAID") return "RECEIVED";
  if (b.status === "INVOICED") return "INVOICED";
  if (b.milestoneRag === "R" || b.milestoneRag === "A" || utcDay(b.due) < utcDay(today)) return "AT_RISK";
  return "ON_TRACK";
}

/** This month, this quarter, next quarter (calendar). */
export function pipelinePeriods(today: Date) {
  const m0 = monthStart(today);
  const q0 = new Date(Date.UTC(today.getUTCFullYear(), Math.floor(today.getUTCMonth() / 3) * 3, 1));
  const q1 = addMonths(q0, 3);
  const end = (d: Date) => new Date(d.getTime() - DAY);
  const ql = (d: Date) => `${MON[d.getUTCMonth()]} to ${MON[addMonths(d, 2).getUTCMonth()]} ${addMonths(d, 2).getUTCFullYear()}`;
  return [
    { id: "m", label: "This Month", sub: `${MON[m0.getUTCMonth()]} ${m0.getUTCFullYear()}`, from: m0, to: end(addMonths(m0, 1)) },
    { id: "q", label: "This Quarter", sub: ql(q0), from: q0, to: end(q1) },
    { id: "nq", label: "Next Quarter", sub: ql(q1), from: q1, to: end(addMonths(q1, 3)) },
  ];
}

export function pipeline(bills: Bill[], today: Date) {
  return pipelinePeriods(today).map((p) => {
    const lines = bills.filter((b) => b.due >= p.from && b.due <= p.to).map((b) => ({ ...b, kind: pipeKind(b, today) }));
    const by = Object.fromEntries((Object.keys(PIPE) as PipeKind[]).map((k) => [k, lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0)])) as Record<PipeKind, number>;
    return { ...p, lines, by, total: lines.reduce((s, l) => s + l.amount, 0) };
  });
}

/** The next unbilled billing event (oldest planned first, so an overdue one shows as late). */
export function nextBilling(bills: Bill[]) {
  return [...bills].filter((b) => b.status === "PLANNED").sort((a, b) => a.due.getTime() - b.due.getTime())[0] ?? null;
}

// ---------------------------------------------------------------- S-curves in money
const cumulative = (dates: Date[], items: { at: Date; v: number }[]) => dates.map((d) => items.filter((x) => x.at <= d).reduce((s, x) => s + x.v, 0));

/**
 * Revenue S-curve: baseline = billing plan by due date; actual = invoiced or paid, by invoice date (else due date),
 * up to today; forecast from today = actual + everything still planned (overdue planned items land in the current month).
 */
export function revenueCurves(dates: Date[], bills: (Bill & { invoicedOn?: Date | null })[], today: Date) {
  const baseline = cumulative(dates, bills.map((b) => ({ at: b.due, v: b.amount })));
  const billed = bills.filter((b) => b.status !== "PLANNED").map((b) => ({ at: b.invoicedOn ?? b.due, v: b.amount }));
  const actual = cumulative(dates, billed).map((v, i) => (monthStart(dates[i]) > today ? null : v));
  const planned = bills.filter((b) => b.status === "PLANNED").map((b) => ({ at: b.due < today ? monthEnd(today) : b.due, v: b.amount }));
  const actNow = billed.filter((x) => x.at <= today).reduce((s, x) => s + x.v, 0);
  const forecast = dates.map((d) => (monthEnd(d) < monthEnd(today) ? null : actNow + planned.filter((x) => x.at <= d).reduce((s, x) => s + x.v, 0)));
  return { baseline, actual, forecast };
}

/** Cost S-curve: baseline = budget spread along the planned progress curve; actual = cost lines; forecast = actual + (EAC - actual) spread along the remaining plan. */
export function costCurves(dates: Date[], planned: number[], costs: { month: Date; amount: number }[], today: Date, budget: number | null, eac: number | null) {
  const baseline = budget ? planned.map((p) => p * budget) : null;
  const actual = cumulative(dates, costs.map((c) => ({ at: c.month, v: c.amount }))).map((v, i) => (monthStart(dates[i]) > today ? null : v));
  const ti = dates.findIndex((d) => d >= today);
  const acNow = costs.filter((c) => c.month <= today).reduce((s, c) => s + c.amount, 0);
  let forecast: (number | null)[] = dates.map(() => null);
  if (eac != null && ti >= 0) {
    const p0 = planned[ti] ?? 0;
    const rest = Math.max(0, eac - acNow);
    forecast = dates.map((_, i) => (i < ti ? null : acNow + rest * (p0 >= 1 ? 1 : Math.max(0, (planned[i] - p0) / (1 - p0)))));
  }
  return { baseline, actual, forecast, actualNow: acNow };
}

// ---------------------------------------------------------------- overheads (Manas, 18 Dec: settings per program, standard defaults)
/** Standard overhead per FTE per month when a program has not set its own (seat, laptop, IT, admin). */
export const STANDARD_OVERHEAD_PER_EMPLOYEE: Record<string, number> = { INR: 15_000, USD: 250, EUR: 230, GBP: 200 };
export const STANDARD_COMPANY_OVERHEAD_PCT = 12;
export const standardPerEmployee = (currency: string) => STANDARD_OVERHEAD_PER_EMPLOYEE[currency] ?? 250;

export type OverheadSettings = { perEmployee: number; mode: "PCT" | "FIXED"; pct: number; fixedMonthly: number };

/**
 * Overhead cost lines per month, from the first month with direct cost up to the month of `asOf`:
 * employee overhead = FTE x per-employee rate; company overhead = % of (direct + employee overhead), or a fixed monthly amount.
 */
export function overheadLines(direct: { month: Date; amount: number }[], fte: number, s: OverheadSettings, asOf: Date) {
  if (!direct.length) return [];
  const first = direct.reduce((m, c) => (c.month < m ? c.month : m), direct[0].month);
  const out: { month: Date; category: string; label: string; amount: number }[] = [];
  for (let m = monthStart(first); m <= asOf; m = addMonths(m, 1)) {
    const d = direct.filter((c) => c.month.getTime() === m.getTime()).reduce((a, c) => a + c.amount, 0);
    const emp = fte * s.perEmployee;
    const co = s.mode === "FIXED" ? s.fixedMonthly : (s.pct / 100) * (d + emp);
    if (emp) out.push({ month: m, category: "EMPLOYEE_OVERHEAD", label: `Employee overhead (${Math.round(fte * 10) / 10} FTE)`, amount: emp });
    if (co) out.push({ month: m, category: "COMPANY_OVERHEAD", label: s.mode === "FIXED" ? "Company overhead (fixed)" : `Company overhead (${s.pct}%)`, amount: co });
  }
  return out;
}

// ---------------------------------------------------------------- project-level overhead staff (Manas, 19 Dec)
/**
 * General Management people at project level: each month, their monthly salary x their allocation % to this program,
 * from the first month with direct cost up to the month of `asOf` (same months as overheadLines). One line a month.
 */
export function projectOverheadLines(direct: { month: Date }[], staff: { monthly: number; pct: number }[], asOf: Date) {
  const amount = staff.reduce((s, x) => s + x.monthly * (x.pct / 100), 0);
  if (!direct.length || !amount) return [];
  const first = direct.reduce((m, c) => (c.month < m ? c.month : m), direct[0].month);
  const out: { month: Date; category: string; label: string; amount: number }[] = [];
  for (let m = monthStart(first); m <= asOf; m = addMonths(m, 1)) out.push({ month: m, category: "PROJECT_OVERHEAD", label: `Project-level overhead staff (${staff.length})`, amount });
  return out;
}
