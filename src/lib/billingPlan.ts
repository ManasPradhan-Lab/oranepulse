// Program setup › Financial: how the customer pays, and the billing schedule that follows from it.
// Pure (no DB), so the setup page preview, the "Create Billing Plan" action and the tests share it.
// Payment model and terms are per-program settings (finance.paymentModel and friends in src/lib/settings.ts).

export const PAYMENT_MODELS = [
  { value: "MILESTONE", label: "Milestone-Wise", help: "One payment per contract milestone, by its value or weight." },
  { value: "ONE_TIME", label: "One-Time Payment", help: "The whole contract value in one payment, at start, at go-live (end) or on a date." },
  { value: "MONTHLY", label: "Monthly Fixed Fee", help: "Equal monthly instalments from the start month to the end month (fixed fee, AMS retainer)." },
  { value: "TM", label: "Time and Material", help: "Billed each month from approved timesheets at the rate card; no fixed schedule." },
  { value: "CUSTOM", label: "Custom Schedule", help: "Your own payment lines, added one by one." },
] as const;
export type PaymentModel = (typeof PAYMENT_MODELS)[number]["value"];

export type PlanMilestone = { id: string; code: string; ref?: string | null; name: string; due: Date | null; value: number | null; weightPct: number | null };
export type PlanInput = {
  model: PaymentModel;
  contractValue: number | null;
  start: Date | null;
  end: Date | null;
  milestones: PlanMilestone[];
  advancePct?: number; // paid at start, taken pro rata off every later line
  retentionPct?: number; // held back from every line, released at the end
  termsDays?: number; // payment due this many days after the billing event
  oneTimeOn?: "START" | "END" | "DATE";
  oneTimeDate?: Date | null;
  billedMilestoneIds?: string[]; // milestones already invoiced or paid: not billed again
};
export type PlanLine = { label: string; due: Date; amount: number; milestoneId: string | null; kind: "ADVANCE" | "MILESTONE" | "ONE_TIME" | "MONTHLY" | "RETENTION" };
export type Plan = { lines: PlanLine[]; warnings: string[]; total: number };

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/** Share of the contract per milestone: its value where set; the rest of the contract is split over the others by
 *  weight, and milestones with neither share what is left of 100% equally (same rule as the Milestones page). */
export function milestoneShares(ms: PlanMilestone[], contractValue: number): number[] {
  const fixed = ms.reduce((s, m) => s + (m.value ?? 0), 0);
  const rest = ms.filter((m) => m.value == null);
  const remaining = Math.max(0, contractValue - fixed);
  const weighted = rest.reduce((s, m) => s + (m.weightPct ?? 0), 0);
  const blanks = rest.filter((m) => m.weightPct == null).length;
  const leftPct = Math.max(0, 100 - weighted);
  return ms.map((m) => {
    if (m.value != null) return m.value;
    const pct = m.weightPct ?? (blanks ? leftPct / blanks : 0);
    const denom = blanks ? 100 : weighted || 1; // explicit weights alone: scale them to the whole remainder
    return (remaining * pct) / denom;
  });
}

export function planBilling(i: PlanInput): Plan {
  const warnings: string[] = [];
  const cv = i.contractValue ?? 0;
  const terms = Math.max(0, i.termsDays ?? 0);
  const adv = i.model === "ONE_TIME" ? 0 : Math.min(100, Math.max(0, i.advancePct ?? 0)) / 100;
  const ret = i.model === "ONE_TIME" ? 0 : Math.min(100, Math.max(0, i.retentionPct ?? 0)) / 100;
  if (i.model === "TM") return { lines: [], warnings: ["Time and Material is billed each month from approved timesheets, so there is no fixed schedule. Add expected invoices on the P&L page if you want them in the forecast."], total: 0 };
  if (i.model === "CUSTOM") return { lines: [], warnings: [], total: 0 };
  if (!cv) return { lines: [], warnings: ["Enter the contract value first."], total: 0 };

  // base events, before advance and retention: { label, date, amount, milestoneId }
  type Ev = { label: string; date: Date; amount: number; milestoneId: string | null; kind: PlanLine["kind"] };
  let events: Ev[] = [];
  if (i.model === "ONE_TIME") {
    const on = i.oneTimeOn ?? "END";
    const date = on === "START" ? i.start : on === "DATE" ? i.oneTimeDate ?? null : i.end;
    if (!date) return { lines: [], warnings: [on === "DATE" ? "Enter the payment date." : `Enter the program ${on === "START" ? "start" : "end"} date under Master.`], total: 0 };
    events = [{ label: "One-Time Payment", date, amount: cv, milestoneId: null, kind: "ONE_TIME" }];
  } else if (i.model === "MONTHLY") {
    if (!i.start || !i.end || i.end < i.start) return { lines: [], warnings: ["Monthly instalments need the program start and end dates under Master."], total: 0 };
    const months: Date[] = [];
    for (let y = i.start.getUTCFullYear(), m = i.start.getUTCMonth(); y < i.end.getUTCFullYear() || (y === i.end.getUTCFullYear() && m <= i.end.getUTCMonth()); m === 11 ? (y++, (m = 0)) : m++)
      months.push(new Date(Date.UTC(y, m + 1, 0))); // last day of the month
    events = months.map((d, k) => ({ label: `Instalment ${k + 1} of ${months.length} · ${d.toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}`, date: d, amount: cv / months.length, milestoneId: null, kind: "MONTHLY" }));
  } else {
    if (!i.milestones.length) return { lines: [], warnings: ["Add the contract milestones first (below)."], total: 0 };
    const shares = milestoneShares(i.milestones, cv);
    const sum = shares.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - cv) > 0.5) warnings.push(`Milestone values add up to ${r2(sum).toLocaleString()}, not the contract value ${cv.toLocaleString()}. The schedule follows the milestones.`);
    const billed = new Set(i.billedMilestoneIds ?? []);
    const noDue: string[] = [], dropped: string[] = [];
    events = i.milestones.flatMap((m, k) => {
      const tag = m.ref ?? m.code;
      if (billed.has(m.id)) return [];
      if (!m.due && !i.end) { dropped.push(tag); return []; }
      if (!m.due) noDue.push(tag);
      return [{ label: `${tag} · ${m.name}`, date: (m.due ?? i.end) as Date, amount: shares[k], milestoneId: m.id, kind: "MILESTONE" as const }];
    });
    if (billed.size) warnings.push(`${i.milestones.filter((m) => billed.has(m.id)).length} milestone(s) already invoiced or paid are kept as they are and not billed again.`);
    if (noDue.length) warnings.push(`No due date, so the program end date is used: ${noDue.join(", ")}.`);
    if (dropped.length) warnings.push(`Left out (no due date and no program end date under Master): ${dropped.join(", ")}.`);
  }

  const base = events.reduce((s, e) => s + e.amount, 0);
  const lines: PlanLine[] = [];
  if (adv > 0) {
    if (!i.start) warnings.push("The advance has no program start date, so it is due on the first billing date.");
    const when = i.start ?? events.map((e) => e.date).sort((a, b) => +a - +b)[0];
    lines.push({ label: `Advance ${r2(adv * 100)}%`, due: addDays(when, terms), amount: r2(base * adv), milestoneId: null, kind: "ADVANCE" });
  }
  for (const e of [...events].sort((a, b) => +a.date - +b.date))
    lines.push({ label: e.label, due: addDays(e.date, terms), amount: r2(e.amount * (1 - adv) * (1 - ret)), milestoneId: e.milestoneId, kind: e.kind });
  if (ret > 0) {
    const last = i.end ?? events.map((e) => e.date).sort((a, b) => +b - +a)[0];
    lines.push({ label: `Retention Release ${r2(ret * 100)}%`, due: addDays(last, terms), amount: r2(base * (1 - adv) * ret), milestoneId: null, kind: "RETENTION" });
  }
  // rounding: the biggest line absorbs the cents so the schedule adds up to the base exactly
  const diff = r2(r2(base) - lines.reduce((s, l) => s + l.amount, 0));
  if (diff && lines.length) { const big = lines.reduce((a, b) => (b.amount > a.amount ? b : a)); big.amount = r2(big.amount + diff); }
  return { lines, warnings, total: r2(lines.reduce((s, l) => s + l.amount, 0)) };
}
