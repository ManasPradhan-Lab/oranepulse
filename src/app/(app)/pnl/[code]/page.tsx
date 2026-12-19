import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { canEdit, canManageProgram, roleIn } from "@/lib/permissions";
import { Rag } from "@/components/Shell";
import { DateInput } from "@/components/DateInput";
import { fmtMoney, monthEnds, monthLabel, revenueCurves, costCurves, plannedCurve, PIPE, pipeKind, addMonths, monthStart } from "@/lib/insight/finance";
import { COST_CATEGORIES } from "@/lib/insight/csv";
import { loadPrograms, canViewPnl } from "@/server/insight/data";
import { addBilling, setBillingStatus, deleteBilling, addCost, deleteCost, saveFinance, importFinance } from "@/server/insight/actions";
import { Tile, Widget, ProgressCurve, PipelineCards, PipelineLines } from "@/components/insight/blocks";
import { LineChart, Columns, C } from "@/components/insight/charts";
import { href } from "@/lib/insight/links";

export const metadata = { title: "P&L · Orane Pulse" };

export default async function PnlPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; ok?: string; period?: string }> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const [s] = await loadPrograms(user, { code });
  if (!s || !canViewPnl(user, s.p.id) || !s.fin) notFound();
  const f = s.fin;
  const cur = s.p.currency;
  const edit = canEdit(roleIn(user, s.p.id)!, "PNL");
  const today = s.asOf;

  const starts = [...s.tasks.map((t) => t.plannedStart), ...f.bills.map((b) => b.due), ...f.costs.map((c) => c.month), addMonths(monthStart(today), -3)].filter(Boolean) as Date[];
  const ends = [...s.tasks.map((t) => t.plannedEnd), ...f.bills.map((b) => b.due), addMonths(monthStart(today), 3)].filter(Boolean) as Date[];
  const dates = monthEnds(new Date(Math.min(...starts.map((d) => d.getTime()))), new Date(Math.max(...ends.map((d) => d.getTime()))));
  const ti = dates.findIndex((d) => d >= today);
  const rev = revenueCurves(dates, f.bills, today);
  const cost = costCurves(dates, plannedCurve(s.tasks, dates), f.costs, today, f.budget, f.eac);
  const byMonth = new Map<string, Record<string, number>>();
  for (const c of f.costs) { const k = c.month.toISOString().slice(0, 7); const m = byMonth.get(k) ?? {}; m[c.category] = (m[c.category] ?? 0) + c.amount; byMonth.set(k, m); }
  const months = [...byMonth.keys()].sort();
  const catColor: Record<string, string> = { LABOUR: C.blue, CONTRACTOR: C.purple, TRAVEL: C.amber, OVERHEAD: C.baseline, OTHER: C.grey, EMPLOYEE_OVERHEAD: C.light, COMPANY_OVERHEAD: C.dark, PROJECT_OVERHEAD: C.actual };
  const CHART_CATS = [...COST_CATEGORIES, "EMPLOYEE_OVERHEAD", "COMPANY_OVERHEAD", "PROJECT_OVERHEAD"];
  const catLabel = (c: string) => c.split("_").map((w) => w[0] + w.slice(1).toLowerCase()).join(" ");

  return (
    <>
      <div className="crumbs"><Link href="/pnl">P&amp;L</Link> › {s.p.code}</div>
      <h1>P&amp;L · {s.p.number} {s.p.name}</h1>
      <p className="muted">As of {formatDate(today)}. Earned value = contract value × {s.p.type === "AMS" ? "share of fees due to date" : "actual progress"} ({pct(f.earnedPct)}). Margin = earned value − actual cost (direct cost plus employee and company overheads from Program Settings, and project-level overhead staff: salary × allocation). Forecast cost (EAC) = budget ÷ cost performance.</p>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}

      <div className="tiles">
        <Tile label="Contract Value" v={fmtMoney(f.contractValue, cur)} sub={f.contractValue ? "base contract" : "not set yet"} />
        <Tile label="Earned Value" v={fmtMoney(f.ev, cur)} sub={s.p.type === "AMS" ? `${pct(f.earnedPct)} of fees due` : `${pct(s.r.actual)} done`} />
        <Tile label="Actual Cost" v={fmtMoney(f.actualCost, cur)} sub={<>direct {fmtMoney(f.directCost, cur)} + overheads {fmtMoney(f.actualCost - f.directCost, cur)}{f.budget ? ` · budget ${fmtMoney(f.budget, cur)}` : ""}</>} />
        <Tile label="Margin" v={<>{fmtMoney(f.margin, cur)} <Rag r={f.marginRag} /></>} sub={`${Math.round(f.marginPct * 100)}% of EV · target ${f.target}%`} tone={f.margin < 0 ? "bad" : undefined} />
        <Tile label="Forecast at Completion" v={fmtMoney(f.eac, cur)} sub={f.forecastMargin == null ? "needs progress or budget" : `forecast margin ${Math.round(f.forecastMargin * 100)}%${f.cpi ? ` · CPI ${f.cpi.toFixed(2)}` : ""}`} />
        <Tile label="Billed / Received" v={fmtMoney(f.billed, cur)} sub={`received ${fmtMoney(f.paid, cur)} · unbilled work ${fmtMoney(f.unbilledEv, cur)}`} />
      </div>

      <p className="muted small">
        Rules for this program: earned value by {({ PROGRESS: "% complete", FEES_DUE: "billing due to date", BILLED: "invoiced or paid to date" } as Record<string, string>)[f.evMethod] ?? f.evMethod}
        {" · "}forecast cost by {f.eacMethod === "LINEAR" ? "actual cost ÷ % complete" : "budget ÷ cost performance"}
        {" · "}{f.includeOverheads ? <>overheads on: {fmtMoney(f.overhead.perEmployee, cur)} per FTE month{f.perEmployeeIsStandard ? " (standard)" : ""} for {Math.round(f.fte * 10) / 10} FTE, company {f.overhead.mode === "FIXED" ? `${fmtMoney(f.overhead.fixedMonthly, cur)} per month` : `${f.overhead.pct}%`}</> : "overheads off"}
        {" · "}forecast finish from the last {s.forecastWindowDays} days.{" "}
        {canManageProgram(roleIn(user, s.p.id)!) && <Link href={`/programs/${s.p.code}/settings`}>Change in Program Settings</Link>}
      </p>
      <Widget title="Revenue Pipeline"><PipelineCards bills={f.bills} today={today} currency={cur} drill={(id) => `?period=${id}`} /></Widget>
      {sp.period && <PipelineLines bills={f.bills} today={today} period={sp.period} currency={cur} codeOf={() => s.p.code} />}

      <div className="cols">
        <Widget title="Revenue S-Curve">
          <LineChart label="Revenue baseline, actual and forecast" cats={dates.map(monthLabel)} todayIndex={ti} yFmt={(v) => fmtMoney(v, cur)}
            series={[{ label: "Baseline (Billing Plan)", color: C.baseline, values: rev.baseline, dash: true }, { label: "Actual (Invoiced)", color: C.actual, values: rev.actual, width: 2.5 }, { label: "Forecast", color: C.forecast, values: rev.forecast, dash: true }]} />
        </Widget>
        <Widget title="Cost S-Curve">
          <LineChart label="Cost baseline, actual and forecast" cats={dates.map(monthLabel)} todayIndex={ti} yFmt={(v) => fmtMoney(v, cur)}
            series={[...(cost.baseline ? [{ label: "Baseline (Budget)", color: C.baseline, values: cost.baseline, dash: true }] : []), { label: "Actual", color: C.cost, values: cost.actual, width: 2.5 }, { label: "Forecast (EAC)", color: C.forecast, values: cost.forecast, dash: true }]} />
        </Widget>
      </div>
      <Widget title="Progress S-Curve" right={<Link href={href.dashboard("program", { p: s.p.code })}>Program Dashboard</Link>}><ProgressCurve s={s} /></Widget>

      <Widget title={<>Billing Plan <span className="muted">({f.bills.length})</span></>} right={<><a href={`/api/insight/export?p=${s.p.code}&kind=billing`}>Export CSV</a></>}>
        <table>
          <thead><tr><th>Due</th><th>What</th><th>Milestone</th><th className="num">Amount</th><th>Status</th><th>Invoice</th>{edit && <th>Change</th>}</tr></thead>
          <tbody>
            {f.bills.map((b) => {
              const k = pipeKind(b, today);
              const ms = s.milestones.find((m) => m.id === b.milestoneId);
              return (
                <tr key={b.id}>
                  <td className={`nw ${k === "AT_RISK" && b.due < today ? "late-text" : ""}`}>{formatDate(b.due)}</td><td>{b.label}</td>
                  <td className="nw">{ms ? <Link href={href.milestone(s.p.code, ms.id)}>{ms.ref ?? ms.code} <Rag r={ms.rag} /></Link> : "–"}</td>
                  <td className="num">{fmtMoney(b.amount, cur)}</td>
                  <td><span className="loz" style={{ background: `color-mix(in srgb, ${PIPE[k].color} 22%, transparent)`, color: "var(--text)" }}>{PIPE[k].label}</span></td>
                  <td className="small">{b.invoiceNo ?? ""}{b.invoicedOn ? ` · ${formatDate(b.invoicedOn)}` : ""}{b.paidOn ? ` · paid ${formatDate(b.paidOn)}` : ""}</td>
                  {edit && (
                    <td className="nw">
                      <details className="row-edit"><summary>Change</summary>
                      <form action={setBillingStatus} className="stack">
                        <input type="hidden" name="code" value={s.p.code} /><input type="hidden" name="id" value={b.id} />
                        <select name="status" defaultValue={b.status} aria-label="Status"><option value="PLANNED">Planned</option><option value="INVOICED">Invoiced</option><option value="PAID">Paid</option></select>
                        <input name="invoiceNo" placeholder="Invoice No" defaultValue={b.invoiceNo ?? ""} size={10} aria-label="Invoice number" />
                        <label>Date (Invoiced or Paid) <DateInput name="on" /></label>
                        <div className="form-row"><button className="btn primary">Save</button></div>
                      </form>
                      <form action={deleteBilling}><input type="hidden" name="code" value={s.p.code} /><input type="hidden" name="id" value={b.id} /><button className="btn link" aria-label="Remove billing line">Remove This Line</button></form>
                      </details>
                    </td>
                  )}
                </tr>
              );
            })}
            {!f.bills.length && <tr><td colSpan={7} className="muted">No billing plan yet. Add lines below or import the plan from Excel (CSV).</td></tr>}
          </tbody>
        </table>
        {edit && (
          <form action={addBilling} className="form-row mt">
            <input type="hidden" name="code" value={s.p.code} />
            <input name="label" placeholder="What is billed" required />
            <DateInput name="due" label="Due" required />
            <input name="amount" placeholder="Amount" inputMode="decimal" required size={12} />
            <select name="milestoneId" aria-label="Milestone"><option value="">No milestone</option>{s.milestones.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name.slice(0, 40)}</option>)}</select>
            <button className="btn primary">Add Billing Line</button>
          </form>
        )}
      </Widget>

      <Widget title="Cost by Month" right={<a href={`/api/insight/export?p=${s.p.code}&kind=cost`}>Export CSV</a>}>
        {months.length ? (
          <Columns label="Cost by month and category" cats={months.map((m) => monthLabel(new Date(m + "-01T00:00:00Z")))} fmt={(v) => fmtMoney(v, cur)}
            series={CHART_CATS.filter((c) => months.some((m) => byMonth.get(m)![c])).map((c) => ({ label: catLabel(c), color: catColor[c], values: months.map((m) => byMonth.get(m)![c] ?? 0) }))} />
        ) : <p className="muted">No cost lines yet. Timesheets will post labour cost here; add other costs below or import them.</p>}
        <details className="mt">
          <summary>All Cost Lines ({f.costs.length})</summary>
          <table>
            <thead><tr><th>Month</th><th>Category</th><th>Label</th><th className="num">Amount</th>{edit && <th />}</tr></thead>
            <tbody>
              {f.costs.map((c) => (
                <tr key={c.id}><td>{monthLabel(c.month)}</td><td>{catLabel(c.category)}</td><td>{c.label}</td><td className="num">{fmtMoney(c.amount, cur)}</td>
                  {edit && <td>{c.derived ? <span className="muted small">From settings</span> : <form action={deleteCost}><input type="hidden" name="code" value={s.p.code} /><input type="hidden" name="id" value={c.id} /><button className="btn link">Remove</button></form>}</td>}</tr>
              ))}
            </tbody>
          </table>
        </details>
        {edit && (
          <form action={addCost} className="form-row mt">
            <input type="hidden" name="code" value={s.p.code} />
            <input name="month" placeholder="Month, e.g. Dec 2026" required size={14} />
            <select name="category" aria-label="Category">{COST_CATEGORIES.map((c) => <option key={c} value={c}>{c[0] + c.slice(1).toLowerCase()}</option>)}</select>
            <input name="label" placeholder="Label" />
            <input name="amount" placeholder="Amount" inputMode="decimal" required size={12} />
            <button className="btn primary">Add Cost Line</button>
          </form>
        )}
      </Widget>

      {edit && (
        <div className="cols">
          <Widget title="Contract Value, Budget and Target">
            <form action={saveFinance} className="stack">
              <input type="hidden" name="code" value={s.p.code} />
              <label>Contract Value <input name="contractValue" defaultValue={f.contractValue || ""} placeholder="e.g. 4.5M" /></label>
              <label>Cost Budget <input name="budgetCost" defaultValue={f.budget ?? ""} placeholder="e.g. 3.2M" /></label>
              <label>Target Margin % <input name="targetMarginPct" type="number" step="0.5" defaultValue={f.target} /></label>
              <label>Currency <input name="currency" defaultValue={cur} pattern="[A-Z]{3}" size={4} /></label>
              <div><button className="btn primary">Save</button></div>
            </form>
          </Widget>
          <Widget title="Import from Excel">
            <form action={importFinance} className="stack">
              <input type="hidden" name="code" value={s.p.code} />
              <label>What <select name="kind"><option value="billing">Billing Plan</option><option value="cost">Cost Lines</option></select></label>
              <label>File (CSV) <input type="file" name="file" accept=".csv,text/csv" required /></label>
              <label>Mode <select name="mode"><option value="append">Add to what is there</option><option value="replace">Replace everything of this kind</option></select></label>
              <div className="form-row"><button className="btn primary">Import</button>
                <a className="btn" href="/api/insight/template?kind=billing">Billing Template</a><a className="btn" href="/api/insight/template?kind=cost">Cost Template</a></div>
              <p className="muted small">In Excel use File › Save As › CSV UTF-8. Dates can be typed the usual way (19/02/2027, 1902, 19 Feb 2027). If any row is wrong nothing is imported and the lines are listed.</p>
            </form>
          </Widget>
        </div>
      )}
    </>
  );
}
