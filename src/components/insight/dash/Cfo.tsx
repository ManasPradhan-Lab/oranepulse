import Link from "next/link";
import { Rag } from "@/components/Shell";
import { fmtMoney, monthEnds, monthLabel, addMonths, monthStart, daysBetween, type Bill } from "@/lib/insight/finance";
import type { ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, PipelineCards, PipelineLines, NextBill } from "../blocks";
import { Columns, HBars, C } from "../charts";

export function moneyTotals(F: ProgramStat[]) {
  const sum = (f: (s: NonNullable<ProgramStat["fin"]>) => number) => F.reduce((a, s) => a + f(s.fin!), 0);
  const ev = sum((f) => f.ev), cost = sum((f) => f.actualCost);
  return { value: sum((f) => f.contractValue), ev, cost, billed: sum((f) => f.billed), paid: sum((f) => f.paid), receivable: sum((f) => f.receivable), unbilled: sum((f) => f.unbilledEv), marginPct: ev ? (ev - cost) / ev : 0 };
}

export function Cfo({ S, period }: { S: ProgramStat[]; period?: string }) {
  const F = S.filter((s) => s.fin);
  if (!F.length) return <p className="muted">No programs with financials you can see.</p>;
  const cur = F[0].p.currency;
  const today = F[0].asOf;
  const t = moneyTotals(F);
  const bills: Bill[] = F.flatMap((s) => s.fin!.bills);
  const codeOf = (id: string) => S.find((s) => s.p.id === id)?.p.code ?? id;
  const months = monthEnds(addMonths(monthStart(today), -5), addMonths(monthStart(today), 6));
  const inMonth = (d: Date, m: Date) => d.getUTCFullYear() === m.getUTCFullYear() && d.getUTCMonth() === m.getUTCMonth();
  const billedM = months.map((m) => bills.filter((b) => inMonth(b.due, m)).reduce((a, b) => a + b.amount, 0));
  const costM = months.map((m) => F.flatMap((s) => s.fin!.costs).filter((c) => inMonth(c.month, m)).reduce((a, c) => a + c.amount, 0));
  const inv = F.flatMap((s) => s.fin!.bills.filter((b) => b.status === "INVOICED").map((b) => ({ b, s, age: daysBetween(b.invoicedOn ?? b.due, today) })));
  const bands: [string, number, number][] = [["0 to 30 Days", 0, 30], ["31 to 60 Days", 31, 60], ["61 to 90 Days", 61, 90], ["Over 90 Days", 91, Infinity]];
  return (
    <>
      <div className="tiles">
        <Tile label="Contract Value" v={fmtMoney(t.value, cur)} sub={`${F.length} programs`} />
        <Tile label="Earned Value" v={fmtMoney(t.ev, cur)} sub="value of work done" />
        <Tile label="Billed to Date" v={fmtMoney(t.billed, cur)} sub={`received ${fmtMoney(t.paid, cur)}`} />
        <Tile label="Receivables" v={fmtMoney(t.receivable, cur)} sub={`${inv.length} invoices open`} tone={inv.some((x) => x.age > 60) ? "bad" : undefined} />
        <Tile label="Unbilled Work" v={fmtMoney(t.unbilled, cur)} sub="earned, not yet invoiced" />
        <Tile label="Margin" v={`${Math.round(t.marginPct * 100)}%`} sub={`EV ${fmtMoney(t.ev, cur)} − cost ${fmtMoney(t.cost, cur)}`} tone={t.marginPct <= 0 ? "bad" : undefined} />
      </div>
      <Widget title="Revenue Pipeline"><PipelineCards bills={bills} today={today} currency={cur} drill={(id) => `?period=${id}`} /></Widget>
      {period && <PipelineLines bills={bills} today={today} period={period} currency={cur} codeOf={codeOf} />}
      <Widget title="Program Financials">
        <table>
          <thead><tr><th>Program</th><th className="num">Contract</th><th className="num">EV</th><th className="num">Billed</th><th className="num">Received</th><th className="num">Cost</th><th className="num">Margin</th><th className="num">EAC (Cost)</th><th className="num">Forecast Margin</th><th>Next Billing</th></tr></thead>
          <tbody>
            {F.map((s) => { const f = s.fin!; return (
              <tr key={s.p.id}>
                <td><Link href={href.pnl(s.p.code)}>{s.p.number} · {s.p.name}</Link></td>
                <td className="num">{fmtMoney(f.contractValue, cur)}</td><td className="num">{fmtMoney(f.ev, cur)}</td><td className="num">{fmtMoney(f.billed, cur)}</td><td className="num">{fmtMoney(f.paid, cur)}</td><td className="num">{fmtMoney(f.actualCost, cur)}</td>
                <td className="num"><Rag r={f.marginRag} /> {Math.round(f.marginPct * 100)}%</td><td className="num">{fmtMoney(f.eac, cur)}</td><td className="num">{f.forecastMargin == null ? "–" : `${Math.round(f.forecastMargin * 100)}%`}</td>
                <td><NextBill s={s} /></td>
              </tr>
            ); })}
          </tbody>
        </table>
      </Widget>
      <div className="cols">
        <Widget title="Billing Plan and Cost by Month">
          <Columns label="Billing and cost by month" cats={months.map(monthLabel)} fmt={(v) => fmtMoney(v, cur)} series={[{ label: "Billing (Planned or Done)", color: C.blue, values: billedM }, { label: "Cost", color: C.cost, values: costM }]} />
        </Widget>
        <Widget title="Receivables Ageing">
          <HBars rows={bands.map(([l, a, b]) => { const X = inv.filter((x) => x.age >= a && x.age <= b); const v = X.reduce((s, x) => s + x.b.amount, 0); return { label: l, segs: [{ v, color: a > 60 ? C.red : a > 30 ? C.amber : C.blue, title: fmtMoney(v, cur) }], right: `${fmtMoney(v, cur)} · ${X.length}` }; })} />
          <table className="mt">
            <tbody>
              {inv.sort((a, b) => b.age - a.age).slice(0, 8).map(({ b, s, age }) => (
                <tr key={b.id}><td><Link href={href.pnl(s.p.code)}>{s.p.code}</Link> · {b.label}</td><td className="num">{fmtMoney(b.amount, cur)}</td><td className={`nw ${age > 60 ? "late-text" : ""}`}>{age} days</td></tr>
              ))}
            </tbody>
          </table>
        </Widget>
      </div>
    </>
  );
}
