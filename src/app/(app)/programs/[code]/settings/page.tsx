import { ShortCodeInput } from "@/components/ShortCodeInput";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canImportPlan, canManageProgram, roleIn } from "@/lib/permissions";
import { allSettings } from "@/lib/settings";
import { planCloseRelease } from "@/lib/handover";
import { closeTasksMode, closeWorkLine, planCloseWork } from "@/lib/closeWork";
import { getSetting } from "@/lib/settings";
import { formatDate } from "@/lib/dates";
import { SubmitButton } from "@/components/SubmitButton";
import { closeProgram, saveProgramDetails, saveSettings } from "@/server/programs/actions";
import { DateInput } from "@/components/DateInput";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions } from "@/server/masters/options";

export const metadata = { title: "Program Settings · Orane Pulse" };

export default async function ProgramSettings({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; saved?: string; closed?: string; released?: string; bench?: string; work?: string }> }) {
  const { code } = await params;
  const { e, saved, closed, released, bench, work } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canManageProgram(role)) redirect(`/programs/${p.code}`);
  const settings = await allSettings(p.id);
  const release = p.closedAt ? [] : planCloseRelease((await db.resource.findMany({ where: { allocations: { some: { programId: p.id } } }, select: { id: true, name: true, status: true, allocations: { select: { programId: true, pct: true } } } }))
    .map((r) => ({ resourceId: r.id, name: r.name, status: r.status, allocations: r.allocations })), p.id);
  const closeWork = p.closedAt ? null : await planCloseWork(db, p.id, closeTasksMode(await getSetting(p.id, "program.closeTasks")));
  const modules = [...new Set(settings.map((s) => s.def.module))];
  const [portfolios, customers, customer] = await Promise.all([
    db.portfolio.findMany({ where: { OR: [{ active: true }, { id: p.portfolioId }] }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true } }),
    p.customerId ? db.customer.findUnique({ where: { id: p.customerId }, select: { name: true } }) : null,
  ]);
  const currencies = await getOptions("currency");
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Settings</div>
      <div className="page-head"><h1>{p.number} · {p.name} · Settings</h1></div>
      <p className="muted small">Rules that can differ between programs. Anything not set uses the default shown. Field labels for the Plan Grid are under <Link href={`/programs/${p.code}/fields`}>Custom Fields</Link>.</p>
      {e && <p className="notice err">{e.slice(0, 200)}</p>}
      {saved && <p className="notice ok">{saved === "0" ? "No changes." : `Saved ${saved} change${saved === "1" ? "" : "s"}.`}</p>}
      {closed && <p className="notice ok">Program closed. {closed} Project Log entries were removed; the program&apos;s data is kept.{released ? ` ${released} resources were released (allocation 0%)${bench && bench !== "0" ? `, ${bench} now on the bench` : ""}.` : ""}{work ? ` Open work: ${work.slice(0, 200)}.` : ""}</p>}
      <form action={saveProgramDetails} className="widget" id="details">
        <h3>Program Details</h3>
        <input type="hidden" name="program" value={p.code} />
        <div className="form-grid">
          <label><span>Program Name</span><input name="name" required defaultValue={p.name} maxLength={120} /></label>
          <label><span>Short Code</span><ShortCodeInput name="newCode" defaultValue={p.code} current={p.code} />
            <small className="muted">Used in links. The project number {p.number} and all references (e.g. {p.number}-TSK-0001) never change.</small></label>
          <label><span>Portfolio</span><select name="portfolioId" defaultValue={p.portfolioId}>{portfolios.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label><span>Customer</span><input name="customer" list="customers" defaultValue={customer?.name ?? ""} placeholder="Type a name or pick one" /></label>
          <datalist id="customers">{customers.map((c) => <option key={c.name} value={c.name} />)}</datalist>
          <label><span>Currency</span><MasterSelect name="currency" options={currencies} current={p.currency} blank="" /></label>
          <DateInput name="start" label="Start " defaultValue={p.start?.toISOString()} />
          <DateInput name="end" label="End " defaultValue={p.end?.toISOString()} />
        </div>
        <SubmitButton>Save Details</SubmitButton>
      </form>
      {canImportPlan(role) && (
        <section className="widget" id="excel">
          <h3>Programme Excel</h3>
          <p className="muted small">
            One .xlsx with the whole programme: Tasks, Streams, Modules, Milestones, Team and Custom Fields, each row with its Pulse ID.
            Edit it or add rows (leave the Pulse ID blank on new rows), then upload it with Update Plan. You see every change and approve before anything is saved.
            Only Program, Delivery or Portfolio Managers and Admin can download or upload it.
          </p>
          <div className="form-row">
            <a className="btn primary" href={`/api/import/export?program=${encodeURIComponent(p.code)}`} download>Download Whole Programme</a>
            <Link className="btn" href={`/programs/${p.code}/update`}>Update Plan (Upload)</Link>
          </div>
        </section>
      )}
      <form action={saveSettings}>
        <input type="hidden" name="program" value={p.code} />
        {modules.map((m) => (
          <section className="widget" key={m}>
            <h3>{m}</h3>
            <div className="form-grid">
              {settings.filter((s) => s.def.module === m).map(({ def, value, isDefault }) => (
                <label key={def.key} title={def.key}>
                  <span>{def.label}{!isDefault && <em className="small muted"> · changed</em>}</span>
                  {def.type === "bool" ? (
                    <input type="checkbox" name={def.key} defaultChecked={value === true} />
                  ) : def.type === "select" ? (
                    <select name={def.key} defaultValue={String(value)}>{def.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  ) : def.type === "number" ? (
                    <input type="number" name={def.key} defaultValue={value == null ? "" : String(value)} min={def.min} max={def.max} step="any" placeholder={def.default === null ? "Not set" : undefined} />
                  ) : (
                    <input name={def.key} defaultValue={String(value ?? "")} />
                  )}
                  {def.help && <small className="muted">{def.help}</small>}
                </label>
              ))}
            </div>
          </section>
        ))}
        <SubmitButton>Save Settings</SubmitButton>
      </form>
      <section className="widget">
        <h3>Close Program</h3>
        {p.closedAt ? (
          <p>Closed on {formatDate(p.closedAt)}. Its Project Log was cleared; all program data is kept.</p>
        ) : (
          <form action={closeProgram} className="form-grid">
            <input type="hidden" name="program" value={p.code} />
            <p className="small full">Closing keeps every task, document and record, and removes this program&apos;s Project Log to save space. This cannot be undone.</p>
            <div className="full">
              <p className="small"><b>{release.length ? `These ${release.length} resources are released (allocation becomes 0%):` : "Nobody is allocated to this program, so nobody is released."}</b></p>
              {release.length > 0 && (
                <div style={{ maxHeight: 320, overflow: "auto" }}><table data-nosort>
                  <thead><tr><th>Resource</th><th>Allocation Here</th><th>After Closing</th></tr></thead>
                  <tbody>{release.map((r) => <tr key={r.resourceId}><td><Link href={`/resources/${encodeURIComponent(r.resourceId)}?tab=allocation`}>{r.name}</Link></td><td>{r.pct}%</td><td>{r.seat ? "Open seat closed" : r.toBench ? "0%, moves to On Bench" : r.otherPct ? `0% here, still ${r.otherPct}% on other programs` : "0%, keeps their current status"}</td></tr>)}</tbody>
                </table></div>
              )}
            </div>
            {closeWork && (
              <p className="small full"><b>Open work:</b> {closeWork.changes.length ? `${closeWorkLine(closeWork)}.` : "nothing open, nothing changes."} Change what happens to open tasks with the setting Open Tasks When The Program Closes (above, under Close Program).</p>
            )}
            <label>Type {p.code} to confirm<input name="confirm" autoComplete="off" /></label>
            <div className="full"><SubmitButton className="btn danger">Close Program</SubmitButton></div>
          </form>
        )}
      </section>
    </>
  );
}
