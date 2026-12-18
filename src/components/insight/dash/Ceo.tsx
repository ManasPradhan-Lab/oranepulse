import Link from "next/link";
import { pct } from "@/lib/progress";
import { formatDate } from "@/lib/dates";
import { Rag } from "@/components/Shell";
import { fmtMoney, monthEnds, monthLabel, progressForecast, revenueCurves, costCurves, plannedCurve, daysBetween, addMonths, monthStart, type Bill } from "@/lib/insight/finance";
import { snapshotsFor, type ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, PipelineCards, PipelineLines, portfolioProgress, delta } from "../blocks";
import { LineChart, HBars, C } from "../charts";
import { moneyTotals } from "./Cfo";

const PALETTE = [C.actual, C.purple, C.green, C.amber, C.red, C.blue];

export async function CeoExecution({ S }: { S: ProgramStat[] }) {
  const g = portfolioProgress(S);
  const snaps = await snapshotsFor(S.map((s) => s.p.id));
  const today = S[0]?.asOf ?? new Date();
  const dates = monthEnds(addMonths(monthStart(today), -9), addMonths(monthStart(today), 6));
  const rows = S.map((s) => {
    const sn = snaps.filter((x) => x.programId === s.p.id);
    const fc = progressForecast(dates, sn, s.asOf, s.r.actual, s.forecastWindowDays);
    const end = s.tasks.reduce<Date | null>((m, t) => (t.plannedEnd && (!m || t.plannedEnd > m) ? t.plannedEnd : m), null);
    const slip = fc.finish && end ? daysBetween(end, fc.finish) : null;
    return { s, sn, fc, end, slip };
  });
  const trend = rows.map((r, i) => ({
    label: r.s.p.code, color: PALETTE[i % PALETTE.length], width: 2,
    values: dates.map((d) => (d > today ? null : d >= addMonths(monthStart(today), 0) ? r.s.r.actual - r.s.r.expected : (() => { const x = r.sn.filter((y) => y.asOf <= d).pop(); return x ? x.actualPct - x.expectedPct : null; })())),
  }));
  const ms = S.flatMap((s) => s.milestones.filter((m) => m.due && m.due >= today && daysBetween(today, m.due) <= 90).map((m) => ({ s, m }))).sort((a, b) => a.m.due!.getTime() - b.m.due!.getTime());
  return (
    <>
      <div className="tiles">
        <Tile label="Portfolio Progress" v={pct(g.actual)} sub={<>expected {pct(g.expected)} · {delta(g.actual, g.expected)}</>} />
        <Tile label="Programs On Track" v={`${S.filter((s) => s.rag === "G").length}/${S.length}`} sub={`${S.filter((s) => s.rag === "R").length} off track`} />
        <Tile label="Forecast Slips" v={rows.filter((r) => (r.slip ?? 0) > 14).length} sub="programs over 2 weeks late at today's pace" tone={rows.some((r) => (r.slip ?? 0) > 14) ? "bad" : undefined} />
        <Tile label="Milestones in 90 Days" v={ms.length} sub={`${ms.filter((x) => x.m.rag === "R").length} red`} />
      </div>
      <Widget title="Schedule Variance Trend (Actual − Expected)">
        <LineChart label="Schedule variance by program" cats={dates.map(monthLabel)} series={trend} yFmt={(v) => `${Math.round(v * 100)} pts`}
          yMax={Math.max(0.05, ...trend.flatMap((t) => t.values.map((v) => Math.abs(v ?? 0))))} />
        <p className="muted small">Points below zero are behind plan. History comes from weekly progress snapshots.</p>
      </Widget>
      <Widget title="Delivery Forecast">
        <table>
          <thead><tr><th>Program</th><th className="num">Actual</th><th className="num">Expected</th><th>Health</th><th>Planned Finish</th><th>Forecast Finish</th><th className="num">Slip</th></tr></thead>
          <tbody>
            {rows.map(({ s, fc, end, slip }) => (
              <tr key={s.p.id}><td><Link href={href.dashboard("program", { p: s.p.code })}>{s.p.number} · {s.p.name}</Link></td><td className="num">{pct(s.r.actual)}</td><td className="num">{pct(s.r.expected)}</td><td><Rag r={s.rag} /></td>
                <td className="nw">{formatDate(end)}</td><td className="nw">{fc.finish ? formatDate(fc.finish) : <span className="muted">Not enough history</span>}</td>
                <td className={`num ${(slip ?? 0) > 14 ? "late-text" : ""}`}>{slip == null ? "–" : slip > 0 ? `${slip} days` : "On time"}</td></tr>
            ))}
          </tbody>
        </table>
      </Widget>
      <Widget title="Milestones in the Next 90 Days">
        <table>
          <tbody>
            {ms.map(({ s, m }) => <tr key={m.id}><td>{s.p.code}</td><td><Link href={href.milestone(s.p.code, m.id)}>{m.ref ?? m.code} · {m.name}</Link></td><td className="nw">{formatDate(m.due)}</td><td className="num">{m.taskCount ? pct(m.r.actual) : "–"}</td><td><Rag r={m.rag} /></td></tr>)}
            {!ms.length && <tr><td className="muted">None due.</td></tr>}
          </tbody>
        </table>
      </Widget>
    </>
  );
}

export function CeoFinancial({ S, period }: { S: ProgramStat[]; period?: string }) {
  const F = S.filter((s) => s.fin);
  if (!F.length) return <p className="muted">No programs with financials.</p>;
  const cur = F[0].p.currency;
  const today = F[0].asOf;
  const t = moneyTotals(F);
  const bills = F.flatMap((s) => s.fin!.bills) as (Bill & { invoicedOn: Date | null })[];
  const first = bills.reduce((m, b) => (b.due < m ? b.due : m), addMonths(monthStart(today), -6));
  const last = bills.reduce((m, b) => (b.due > m ? b.due : m), addMonths(monthStart(today), 6));
  const dates = monthEnds(first, last);
  const rev = revenueCurves(dates, bills, today);
  // Cost: sum of each program's curves (budget spread on its own plan).
  const cc = F.map((s) => costCurves(dates, plannedCurve(s.tasks, dates), s.fin!.costs, today, s.fin!.budget, s.fin!.eac));
  const add = (k: "baseline" | "actual" | "forecast") => dates.map((_, i) => { const v = cc.map((c) => c[k]?.[i] ?? null); return v.every((x) => x == null) ? null : v.reduce<number>((a, x) => a + (x ?? 0), 0); });
  const ti = dates.findIndex((d) => d >= today);
  const codeOf = (id: string) => S.find((s) => s.p.id === id)?.p.code ?? id;
  return (
    <>
      <div className="tiles">
        <Tile label="Contract Value" v={fmtMoney(t.value, cur)} sub={`${F.length} programs`} href="/dashboards/cfo" />
        <Tile label="Billed to Date" v={fmtMoney(t.billed, cur)} sub={`${Math.round((t.billed / (t.value || 1)) * 100)}% of contract`} />
        <Tile label="Received" v={fmtMoney(t.paid, cur)} sub={`${fmtMoney(t.receivable, cur)} receivable`} />
        <Tile label="Margin" v={`${Math.round(t.marginPct * 100)}%`} sub="earned value minus cost" tone={t.marginPct <= 0 ? "bad" : undefined} />
      </div>
      <Widget title="Revenue Pipeline"><PipelineCards bills={bills} today={today} currency={cur} drill={(id) => `?period=${id}`} /></Widget>
      {period && <PipelineLines bills={bills} today={today} period={period} currency={cur} codeOf={codeOf} />}
      <div className="cols">
        <Widget title="Revenue S-Curve">
          <LineChart label="Revenue baseline, actual and forecast" cats={dates.map(monthLabel)} todayIndex={ti} yFmt={(v) => fmtMoney(v, cur)}
            series={[{ label: "Baseline (Billing Plan)", color: C.baseline, values: rev.baseline, dash: true }, { label: "Actual (Invoiced)", color: C.actual, values: rev.actual, width: 2.5 }, { label: "Forecast", color: C.forecast, values: rev.forecast, dash: true }]} />
        </Widget>
        <Widget title="Cost S-Curve">
          <LineChart label="Cost baseline, actual and forecast" cats={dates.map(monthLabel)} todayIndex={ti} yFmt={(v) => fmtMoney(v, cur)}
            series={[{ label: "Baseline (Budget)", color: C.baseline, values: add("baseline"), dash: true }, { label: "Actual", color: C.cost, values: add("actual"), width: 2.5 }, { label: "Forecast (EAC)", color: C.forecast, values: add("forecast"), dash: true }]} />
        </Widget>
      </div>
      <Widget title="Margin by Program">
        <HBars max={1} rows={F.map((s) => ({ label: s.p.code, href: href.pnl(s.p.code), segs: [{ v: Math.max(0, s.fin!.marginPct), color: s.fin!.marginRag === "G" ? C.green : s.fin!.marginRag === "A" ? C.amber : C.red, title: `${Math.round(s.fin!.marginPct * 100)}%` }], right: `${Math.round(s.fin!.marginPct * 100)}% (target ${s.fin!.target}%) · forecast ${s.fin!.forecastMargin == null ? "–" : Math.round(s.fin!.forecastMargin * 100) + "%"}` }))} />
      </Widget>
    </>
  );
}
