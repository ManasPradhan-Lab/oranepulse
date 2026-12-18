// Building blocks shared by the dashboards, P&L and reports.
import Link from "next/link";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { Rag, Bar } from "@/components/Shell";
import { fmtMoney, monthEnds, monthLabel, actualCurve, progressForecast, pipeline, PIPE, type PipeKind, type Bill, daysBetween } from "@/lib/insight/finance";
import { snapshots, plannedSeries, type ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { LineChart, Donut, StackBar, C } from "./charts";

export function Tile({ label, v, sub, href: to, tone }: { label: string; v: React.ReactNode; sub?: React.ReactNode; href?: string; tone?: "bad" | "good" }) {
  const body = <><label>{label}</label><b className={tone === "bad" ? "late-text" : tone === "good" ? "good-text" : ""}>{v}</b>{sub != null && <span>{sub}</span>}</>;
  return to ? <Link className="tile" href={to}>{body}</Link> : <div className="tile">{body}</div>;
}

export function Tabs({ items, on }: { items: { id: string; label: string; href: string }[]; on: string }) {
  return <nav className="tabs">{items.map((t) => <Link key={t.id} href={t.href} className={t.id === on ? "on" : ""}>{t.label}</Link>)}</nav>;
}

export function Widget({ title, right, children }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }) {
  return <section className="widget"><header><span>{title}</span>{right && <span className="wright">{right}</span>}</header>{children}</section>;
}

export const delta = (a: number, e: number) => {
  const v = Math.round((a - e) * 100);
  return <span className={v < 0 ? "late-text" : "good-text"}>{v < 0 ? "▼" : "▲"} {Math.abs(v)} pts</span>;
};

/** Value-weighted portfolio progress when values are known (money roles), else task-duration weighted. */
export function portfolioProgress(S: ProgramStat[]) {
  const val = S.map((s) => (s.fin?.contractValue ?? 0));
  const tot = val.reduce((a, b) => a + b, 0);
  const w = (i: number) => (tot > 0 ? val[i] : Math.max(1, S[i].r.count));
  const W = S.reduce((a, _, i) => a + w(i), 0) || 1;
  return { actual: S.reduce((a, s, i) => a + s.r.actual * w(i), 0) / W, expected: S.reduce((a, s, i) => a + s.r.expected * w(i), 0) / W, byValue: tot > 0 };
}

export function ProgramTable({ S, money }: { S: ProgramStat[]; money: boolean }) {
  return (
    <table>
      <thead><tr><th>Program</th><th>Customer</th><th>Program Manager</th><th>Progress</th><th className="num">Actual</th><th className="num">Expected</th><th>Health</th><th className="num">Late</th><th className="num">Open DEP</th>{money && <><th>Next Billing</th><th className="num">Margin</th></>}</tr></thead>
      <tbody>
        {S.map((s) => (
          <tr key={s.p.id}>
            <td><Link href={href.dashboard("program", { p: s.p.code })}>{s.p.number} · {s.p.name}</Link></td>
            <td>{s.p.customer?.name ?? "–"}</td><td>{s.pm ?? "–"}</td>
            <td><Bar actual={s.r.actual} expected={s.r.expected} /></td><td className="num">{pct(s.r.actual)}</td><td className="num">{pct(s.r.expected)}</td>
            <td><Rag r={s.rag} /></td><td className="num">{s.r.late}</td><td className="num">{s.openDeps.length}</td>
            {money && <><td>{s.fin ? <NextBill s={s} /> : "–"}</td><td className="num">{s.fin ? <Link href={href.pnl(s.p.code)}><Rag r={s.fin.marginRag} /> {Math.round(s.fin.marginPct * 100)}%</Link> : "–"}</td></>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function NextBill({ s }: { s: ProgramStat }) {
  const b = s.fin?.next;
  if (!b) return <span className="muted small">None planned</span>;
  const d = daysBetween(s.asOf, b.due);
  return (
    <Link href={href.pnl(s.p.code)} className="nw">
      <b>{fmtMoney(b.amount, s.p.currency)}</b> <Rag r={b.milestoneRag ?? "N"} />
      <div className={`small ${d < 0 ? "late-text" : "muted"}`}>{formatDate(b.due)} · {d < 0 ? `${-d} days late` : `in ${d} days`}</div>
    </Link>
  );
}

const STATUS = [
  { k: "COMPLETE", label: "Complete", color: C.green },
  { k: "IN_PROGRESS", label: "In Progress", color: C.actual },
  { k: "LATE", label: "Late", color: C.red },
  { k: "ON_HOLD", label: "On Hold", color: C.amber },
  { k: "NOT_STARTED", label: "Not Started", color: C.grey },
];
export function statusOf(t: { kind: string; status: string; pctComplete: number; plannedEnd: Date | null }, asOf: Date) {
  if (t.status === "COMPLETE" || t.pctComplete >= 1) return "COMPLETE";
  if (t.plannedEnd && t.plannedEnd < asOf) return "LATE";
  return t.status;
}
export function StatusDonut({ tasks, asOf, link }: { tasks: ProgramStat["tasks"]; asOf: Date; link?: (status: string) => string }) {
  const L = tasks.filter((t) => t.kind !== "SECTION");
  const n = (k: string) => L.filter((t) => statusOf(t, asOf) === k).length;
  return <Donut label="tasks" center={L.length.toLocaleString("en-US")} parts={STATUS.map((s) => ({ label: s.label, value: n(s.k), color: s.color, href: link?.(s.k) }))} />;
}

/** Program S-curve: planned (from plan dates), actual (weekly snapshots + today) and forecast at the recent pace. */
export async function ProgressCurve({ s }: { s: ProgramStat }) {
  const starts = s.tasks.map((t) => t.plannedStart).filter(Boolean) as Date[];
  const ends = s.tasks.map((t) => t.plannedEnd).filter(Boolean) as Date[];
  if (!starts.length) return <p className="muted">No planned dates yet.</p>;
  const from = new Date(Math.min(...starts.map((d) => d.getTime())));
  const to = new Date(Math.max(...ends.map((d) => d.getTime()), s.asOf.getTime()));
  const dates = monthEnds(from, to);
  const snaps = await snapshots(s.p.id);
  const planned = plannedSeries(s, dates);
  const actual = actualCurve(dates, snaps, s.asOf, s.r.actual);
  const fc = progressForecast(dates, snaps, s.asOf, s.r.actual, s.forecastWindowDays);
  const ti = dates.findIndex((d) => d >= s.asOf);
  return (
    <>
      <LineChart label={`${s.p.code} planned, actual and forecast progress`} cats={dates.map(monthLabel)} yMax={1} todayIndex={ti}
        series={[{ label: "Baseline (Planned)", color: C.baseline, values: planned, dash: true }, { label: "Actual", color: C.actual, values: actual, width: 2.5 }, { label: "Forecast", color: C.forecast, values: fc.values, dash: true }]} />
      <p className="muted small">
        {snaps.length ? `Actual from ${snaps.length} weekly snapshots. ` : "No snapshots yet: actual shows today only. "}
        {fc.finish ? `At the pace of the last ${s.forecastWindowDays} days the program finishes around ${formatDate(fc.finish)}.` : "Not enough history to forecast a finish date."}
      </p>
    </>
  );
}

export function PipelineCards({ bills, today, currency, drill }: { bills: Bill[]; today: Date; currency: string; drill: (id: string) => string }) {
  const P = pipeline(bills, today);
  const kinds = Object.keys(PIPE) as PipeKind[];
  return (
    <div className="pipe">
      {P.map((p) => (
        <Link key={p.id} href={drill(p.id)} className="tile">
          <label>{p.label} · {p.sub}</label>
          <b>{fmtMoney(p.total, currency)}</b>
          <StackBar segs={kinds.map((k) => ({ v: p.by[k], color: PIPE[k].color, title: `${PIPE[k].label}: ${fmtMoney(p.by[k], currency)}` }))} />
          <table className="mini-t"><tbody>{kinds.filter((k) => p.by[k]).map((k) => <tr key={k}><td><i className="sw" style={{ background: PIPE[k].color }} />{PIPE[k].label}</td><td className="num">{fmtMoney(p.by[k], currency)}</td></tr>)}</tbody></table>
        </Link>
      ))}
    </div>
  );
}

export function PipelineLines({ bills, today, period, currency, codeOf }: { bills: Bill[]; today: Date; period: string; currency: string; codeOf: (programId: string) => string }) {
  const p = pipeline(bills, today).find((x) => x.id === period);
  if (!p) return null;
  return (
    <Widget title={<>Revenue Pipeline · {p.label} <span className="muted">({p.sub}, {p.lines.length} billing lines)</span></>}>
      <table>
        <thead><tr><th>Due</th><th>Program</th><th>What</th><th className="num">Amount</th><th>Status</th></tr></thead>
        <tbody>
          {p.lines.sort((a, b) => a.due.getTime() - b.due.getTime()).map((l) => (
            <tr key={l.id}><td className="nw">{formatDate(l.due)}</td><td><Link href={href.pnl(codeOf(l.programId))}>{codeOf(l.programId)}</Link></td><td>{l.label}</td><td className="num">{fmtMoney(l.amount, currency)}</td><td><span className="loz" style={{ background: `color-mix(in srgb, ${PIPE[l.kind].color} 22%, transparent)`, color: "var(--text)" }}>{PIPE[l.kind].label}</span></td></tr>
          ))}
          {!p.lines.length && <tr><td colSpan={5} className="muted">No billing planned in this period.</td></tr>}
        </tbody>
      </table>
    </Widget>
  );
}
