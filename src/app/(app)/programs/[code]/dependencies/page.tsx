// Dependencies register: open items by side, escalation levels by days past Needed By, and the escalation matrix.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { SIDES, SIDE_LABEL, daysLate, depTitle, escalationLevel, neededBy } from "@/lib/delivery";
import { isCustomer } from "@/lib/permissions";
import { programPage } from "@/server/delivery/context";
import { asOf, escalationRules } from "@/server/delivery/escalation";
import { createDependency, importDependencies, saveEscalation } from "@/server/delivery/dependencies";
import { Flash, ImportBox, ProgramTabs } from "@/components/delivery/ui";
import { DepFields } from "@/components/delivery/DepForm";

type SP = { status?: string; side?: string; level?: string; q?: string; e?: string; ok?: string };

export default async function DependenciesPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "dependencies");
  const today = asOf(program);
  const rules = await escalationRules(program.id);
  const all = await db.dependency.findMany({ where: { programId: program.id }, orderBy: { ref: "asc" }, include: { ownerUser: { select: { name: true } } } });
  const lead = may.settings.estimateLeadDays;
  const rows = all.map((d) => ({ d, late: daysLate(d, today, lead), lv: escalationLevel(d, rules, today, lead), need: neededBy(d, lead) }));
  const status = sp.status ?? "OPEN";
  const q = sp.q?.toLowerCase().trim();
  const shown = rows.filter(({ d, lv }) =>
    (status === "ALL" || d.status === status) && (!sp.side || d.ownerSide === sp.side) && (!sp.level || lv?.level === sp.level) &&
    (!q || [d.ref, d.description, d.itemsCovered, d.owner, d.module, d.requestType, ...d.linkedGapCodes].some((x) => x?.toLowerCase().includes(q))));
  const open = rows.filter((r) => r.d.status === "OPEN");
  const members = may.dep.edit
    ? (await db.membership.findMany({ where: { programId: program.id }, include: { user: { select: { id: true, name: true } } } }))
        .filter((m) => !isCustomer(m.role)).map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const lozFor = (l: string) => (l === rules.filter((r) => r.enabled).at(-1)?.level ? "late" : l === "L1" ? "prog" : "risk");

  return (
    <>
      <ProgramTabs program={program} may={may} on="dependencies" />
      <div className="bar-head">
        <h1>Dependencies</h1>
        {may.dep.edit && <ImportBox action={importDependencies} programId={program.id} kind="dependencies" label="dependencies" />}
      </div>
      <p className="muted small">Everything the plan is waiting on. Late items climb the escalation matrix by days past Needed By (as of {formatDate(today)}). “Est.” means no date was given: raised + {lead} days.</p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="tiles">
        {SIDES.map((s) => {
          const L = open.filter((r) => r.d.ownerSide === s);
          return <Link key={s} className="tile" href={`?side=${s}`}><label>Open · {SIDE_LABEL[s]}</label><b>{L.length}</b><span>{L.filter((r) => r.late > 0).length} late</span></Link>;
        })}
        {rules.filter((r) => r.enabled).map((r) => (
          <Link key={r.level} className="tile" href={`?level=${r.level}`}><label>At {r.level}</label><b>{open.filter((x) => x.lv?.level === r.level).length}</b><span>{r.notify}</span></Link>
        ))}
      </div>

      <section className="widget">
        <form className="filters">
          <select name="status" defaultValue={status} aria-label="Status"><option value="OPEN">Open</option><option value="CLOSED">Closed</option><option value="ALL">All</option></select>
          <select name="side" defaultValue={sp.side ?? ""} aria-label="Side"><option value="">All Sides</option>{SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}</select>
          <select name="level" defaultValue={sp.level ?? ""} aria-label="Escalation"><option value="">Any Escalation</option>{rules.map((r) => <option key={r.level}>{r.level}</option>)}</select>
          <input name="q" defaultValue={sp.q} placeholder="Search ID, text, owner, Gap" aria-label="Search" />
          <button className="btn">Filter</button>
          <span className="muted small">{shown.length} shown</span>
        </form>
        <table>
          <thead><tr><th>ID</th><th>Waiting On</th><th>Side</th><th>Type</th><th>Module</th><th>Owner</th><th>Raised</th><th>Needed By</th><th>Days Late</th><th>Escalation</th><th>Status</th></tr></thead>
          <tbody>
            {shown.map(({ d, late, lv, need }) => (
              <tr key={d.id}>
                <td><Link href={`/programs/${program.code}/dependencies/${encodeURIComponent(d.id)}`}><b>{d.ref ?? d.id}</b></Link></td>
                <td>{(() => { const t = depTitle(d); return t.length > 100 ? t.slice(0, 100) + "…" : t; })()}</td>
                <td>{SIDE_LABEL[(d.ownerSide ?? "INTERNAL") as keyof typeof SIDE_LABEL] ?? d.ownerSide}</td><td>{d.requestType}</td><td>{d.module}</td>
                <td>{d.ownerUser?.name ?? d.owner ?? "–"}</td><td>{formatDate(d.raisedOn)}</td>
                <td>{formatDate(need.date)}{need.estimated && <span className="muted small" title={`No date in the register: raised + ${lead} days`}> est.</span>}</td>
                <td style={{ color: late ? "var(--r)" : undefined }}>{late || "·"}</td>
                <td>{lv && <span className={`loz ${lozFor(lv.level)}`} title={lv.notify}>{lv.level}</span>}</td>
                <td><span className={`loz ${d.status === "OPEN" ? "risk" : "done"}`}>{d.status === "OPEN" ? "Open" : "Closed"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="muted">No dependency matches.</p>}
      </section>

      {may.dep.edit && (
        <details className="widget">
          <summary className="btn primary">Raise Dependency</summary>
          <form action={createDependency} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="programId" value={program.id} />
            <DepFields members={members} />
            <div><button className="btn primary">Raise</button></div>
          </form>
        </details>
      )}

      <section className="widget">
        <header>Escalation Matrix</header>
        <p className="muted small">An open dependency reaches a level when it is that many days past its Needed By date. {may.dep.matrix ? "Change it and the levels above recalculate." : ""}</p>
        <form action={saveEscalation}>
          <input type="hidden" name="programId" value={program.id} />
          <table>
            <thead><tr><th>On</th><th>Level</th><th>Days Past Needed By</th><th>Notify</th></tr></thead>
            <tbody>
              {[...rules, ...(may.dep.matrix ? [{ level: "", daysLate: 45, notify: "", enabled: true }] : [])].map((r, i) => (
                <tr key={i}>
                  <td><input type="checkbox" name="enabled" value={i} defaultChecked={r.enabled} disabled={!may.dep.matrix} aria-label="Enabled" /></td>
                  <td><input name="level" defaultValue={r.level} placeholder={r.level ? undefined : `L${rules.length + 1} (new)`} style={{ width: 90 }} readOnly={!may.dep.matrix} aria-label="Level" /></td>
                  <td><input name="daysLate" type="number" min={0} max={365} defaultValue={r.daysLate} style={{ width: 80 }} readOnly={!may.dep.matrix} aria-label="Days" /></td>
                  <td><input name="notify" defaultValue={r.notify} style={{ width: "100%" }} maxLength={200} readOnly={!may.dep.matrix} aria-label="Notify" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {may.dep.matrix && <p><button className="btn">Save Matrix</button> <span className="muted small">Clear a level’s name to remove it.</span></p>}
        </form>
      </section>
    </>
  );
}
