// Contract scope by module (EEP "Detailed Scope"): contract lines and add-ins.
import Link from "next/link";
import { db } from "@/lib/db";
import { programPage } from "@/server/delivery/context";
import { importScope, saveScopeItem } from "@/server/delivery/registers";
import { Flash, ImportBox, Pill, ProgramTabs } from "@/components/delivery/ui";

type SP = { module?: string; source?: string; q?: string; edit?: string; e?: string; ok?: string };

export default async function ScopePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "scope");
  const modules = await db.module.findMany({ where: { stream: { programId: program.id } }, orderBy: { code: "asc" } });
  const all = await db.scopeItem.findMany({ where: { module: { stream: { programId: program.id } } }, include: { module: true }, orderBy: [{ module: { code: "asc" } }, { processCode: "asc" }, { title: "asc" }] });
  const q = sp.q?.toLowerCase().trim();
  const shown = all.filter((s) => (!sp.module || s.moduleId === sp.module) && (!sp.source || s.source === sp.source) &&
    (!q || [s.title, s.processArea, s.processCode, s.type, s.ownerName].some((x) => x?.toLowerCase().includes(q))));
  const editing = sp.edit ? all.find((s) => s.id === sp.edit) ?? null : null;
  const byMod = modules.map((m) => ({ m, n: all.filter((s) => s.moduleId === m.id) })).filter((x) => x.n.length);

  const form = (s: typeof editing) => (
    <form action={saveScopeItem} className="grid2" style={{ marginTop: 10 }}>
      <input type="hidden" name="programId" value={program.id} />
      {s && <input type="hidden" name="id" value={s.id} />}
      <label>Module<select name="moduleId" defaultValue={s?.moduleId ?? sp.module ?? modules[0]?.id}>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
      <label>Process Area<input name="processArea" defaultValue={s?.processArea ?? ""} maxLength={120} /></label>
      <label>Process Code<input name="processCode" defaultValue={s?.processCode ?? ""} maxLength={40} /></label>
      <label className="wide">Scope Item<input name="title" defaultValue={s?.title ?? ""} required maxLength={500} /></label>
      <label>Type<input name="type" defaultValue={s?.type ?? ""} maxLength={80} list="scope-types" /></label>
      <datalist id="scope-types"><option value="Standard" /><option value="Standard + Config" /><option value="Enhancement" /><option value="Custom Development" /></datalist>
      <label>Owner<input name="ownerName" defaultValue={s?.ownerName ?? ""} maxLength={120} /></label>
      <label>Source<select name="source" defaultValue={s?.source ?? "CONTRACT"}><option value="CONTRACT">Contract</option><option value="ADD_IN">Add-in</option></select></label>
      <label>Status<select name="status" defaultValue={s?.status ?? "OPEN"}><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select></label>
      <label className="wide">Detail<textarea name="detail" rows={2} defaultValue={s?.detail ?? ""} maxLength={4000} /></label>
      <div className="form-row"><button className="btn primary">{s ? "Save" : "Add"}</button>{s && <Link href="?">Cancel</Link>}</div>
    </form>
  );

  return (
    <>
      <ProgramTabs program={program} may={may} on="scope" />
      <div className="bar-head">
        <h1>Scope</h1>
        {may.scope.edit && <ImportBox action={importScope} programId={program.id} kind="scope" label="scope items" />}
      </div>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="tiles">
        <Link className="tile" href="?source=CONTRACT"><label>Contract Scope</label><b>{all.filter((s) => s.source === "CONTRACT").length}</b><span>lines</span></Link>
        <Link className="tile" href="?source=ADD_IN"><label>Add-ins</label><b>{all.filter((s) => s.source === "ADD_IN").length}</b><span>added after contract</span></Link>
        {byMod.slice(0, 4).map(({ m, n }) => <Link key={m.id} className="tile" href={`?module=${m.id}`}><label>{m.code}</label><b>{n.length}</b><span>{n.filter((s) => s.status === "CLOSED").length} closed</span></Link>)}
      </div>
      {editing && may.scope.edit && <section className="widget"><header>Edit Scope Item</header>{form(editing)}</section>}
      <section className="widget">
        <form className="filters">
          <select name="module" defaultValue={sp.module ?? ""} aria-label="Module"><option value="">All Modules</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select>
          <select name="source" defaultValue={sp.source ?? ""} aria-label="Source"><option value="">Contract and Add-ins</option><option value="CONTRACT">Contract</option><option value="ADD_IN">Add-in</option></select>
          <input name="q" defaultValue={sp.q} placeholder="Search" aria-label="Search" /><button className="btn">Filter</button>
          {(sp.module || sp.source || sp.q) && <Link href="?">Clear</Link>}<span className="muted small">{shown.length} shown</span>
        </form>
        <table>
          <thead><tr><th>Module</th><th>Process</th><th>Scope Item</th><th>Type</th><th>Owner</th><th>Source</th><th>Status</th>{may.scope.edit && <th />}</tr></thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id}>
                <td>{s.module.code}</td><td>{[s.processCode, s.processArea].filter(Boolean).join(" · ")}</td>
                <td>{s.title}{s.detail && <div className="muted small">{s.detail.slice(0, 160)}</div>}</td>
                <td>{s.type}</td><td>{s.ownerName}</td>
                <td>{s.source === "ADD_IN" ? <span className="loz sign">Add-in</span> : "Contract"}</td><td><Pill s={s.status === "OPEN" ? "Open" : "Closed"} /></td>
                {may.scope.edit && <td><Link href={`?edit=${s.id}`}>Edit</Link></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="muted">No scope items.</p>}
      </section>
      {may.scope.edit && !editing && <details className="widget"><summary className="btn primary">Add Scope Item</summary>{form(null)}</details>}
    </>
  );
}
