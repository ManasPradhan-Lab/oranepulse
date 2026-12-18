// Risk register with a 5 x 5 heat map (likelihood x impact). Internal only: customers never see it.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { heatMap, isClosedStatus, riskScores } from "@/lib/delivery";
import { programPage } from "@/server/delivery/context";
import { createRisk, importRisks } from "@/server/delivery/registers";
import { Flash, ImportBox, Pill, ProgramTabs } from "@/components/delivery/ui";
import { RiskFields } from "@/components/delivery/RiskForm";

type SP = { status?: string; sev?: string; cell?: string; q?: string; e?: string; ok?: string };

export default async function RisksPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "risks");
  const all = await db.risk.findMany({ where: { programId: program.id }, orderBy: { ref: "asc" } });
  const status = sp.status ?? "OPEN";
  const open = all.filter((r) => !isClosedStatus(r.status));
  const [cl, ci] = (sp.cell ?? "").split("x").map(Number);
  const q = sp.q?.toLowerCase().trim();
  const shown = all.filter((r) => {
    const [l, i] = riskScores(r);
    return (status === "ALL" || (status === "OPEN") !== isClosedStatus(r.status)) && (!sp.sev || r.severity === sp.sev) && (!cl || (l === cl && i === ci)) &&
      (!q || [r.ref, r.title, r.ownerName, r.module, r.area].some((x) => x?.toLowerCase().includes(q)));
  }).sort((a, b) => { const [al, ai] = riskScores(a), [bl, bi] = riskScores(b); return bl * bi - al * ai; });
  const heat = heatMap(open);

  return (
    <>
      <ProgramTabs program={program} may={may} on="risks" />
      <div className="bar-head">
        <h1>Risks</h1>
        {may.risk.edit && <ImportBox action={importRisks} programId={program.id} kind="risks" label="risks" />}
      </div>
      <p className="muted small">{may.settings.customersSeeRisks ? "Customer users can read this register (Settings)." : "Internal register: customer users do not see it."} Severity comes from likelihood × impact (15+ High, 8+ Medium).</p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="cols" style={{ gridTemplateColumns: "1fr 320px" }}>
        <div className="tiles" style={{ margin: 0, alignContent: "start" }}>
          <Link className="tile" href="?status=OPEN"><label>Open Risks</label><b>{open.length}</b><span>{all.length - open.length} closed</span></Link>
          {(["High", "Medium", "Low"] as const).map((s) => (
            <Link key={s} className="tile" href={`?sev=${s}`}><label>{s}</label><b>{open.filter((r) => r.severity === s).length}</b><span>open</span></Link>
          ))}
          <div className="tile"><label>Mitigation Overdue</label><b>{open.filter((r) => r.dueDate && r.dueDate < (program.reportDate ?? new Date())).length}</b><span>past due date</span></div>
        </div>
        <section className="widget" style={{ margin: 0 }}>
          <header>Heat Map (Open)</header>
          <div className="heat" role="table" aria-label="Risk heat map: impact by likelihood">
            {[5, 4, 3, 2, 1].map((i) => [
              <div key={`a${i}`} className="ax">{i}</div>,
              ...[1, 2, 3, 4, 5].map((l) => {
                const s = l * i, n = heat[i - 1][l - 1];
                const cls = s >= 20 ? "h5" : s >= 15 ? "h4" : s >= 8 ? "h3" : s >= 4 ? "h2" : "h1";
                return <div key={`${i}${l}`} className={cls}>{n ? <Link href={`?cell=${l}x${i}`} style={{ color: "inherit" }}>{n}</Link> : ""}</div>;
              }),
            ])}
            <div className="ax" /> {[1, 2, 3, 4, 5].map((l) => <div key={l} className="ax">{l}</div>)}
          </div>
          <p className="muted small" style={{ margin: "6px 0 0" }}>Up: impact · Across: likelihood</p>
        </section>
      </div>

      <section className="widget">
        <form className="filters">
          <select name="status" defaultValue={status} aria-label="Status"><option value="OPEN">Open</option><option value="CLOSED">Closed</option><option value="ALL">All</option></select>
          <select name="sev" defaultValue={sp.sev ?? ""} aria-label="Severity"><option value="">All Severities</option><option>High</option><option>Medium</option><option>Low</option></select>
          <input name="q" defaultValue={sp.q} placeholder="Search" aria-label="Search" />
          <button className="btn">Filter</button>{(sp.cell || sp.sev || sp.q) && <Link href="?">Clear</Link>}
        </form>
        <table>
          <thead><tr><th>ID</th><th>Risk</th><th>Module</th><th>Severity</th><th>L × I</th><th>Owner</th><th>Mitigation Due</th><th>Status</th></tr></thead>
          <tbody>
            {shown.map((r) => {
              const [l, i] = riskScores(r);
              return (
                <tr key={r.id}>
                  <td><Link href={`/programs/${program.code}/risks/${encodeURIComponent(r.id)}`}><b>{r.ref ?? r.id}</b></Link></td>
                  <td>{r.title.length > 110 ? r.title.slice(0, 110) + "…" : r.title}</td><td>{r.module ?? r.area}</td>
                  <td><Pill s={r.severity} tone={r.severity === "High" ? "late" : r.severity === "Medium" ? "risk" : "todo"} /></td>
                  <td>{l} × {i}</td><td>{r.ownerName ?? "–"}</td><td>{formatDate(r.dueDate) || "–"}</td><td><Pill s={r.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length && <p className="muted">No risk matches.</p>}
      </section>

      {may.risk.edit && (
        <details className="widget">
          <summary className="btn primary">Raise Risk</summary>
          <form action={createRisk} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="programId" value={program.id} />
            <RiskFields />
            <div><button className="btn primary">Raise</button></div>
          </form>
        </details>
      )}
    </>
  );
}
