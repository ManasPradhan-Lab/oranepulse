// Deliverables by milestone: build status, customer sign-off and evidence.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { programPage } from "@/server/delivery/context";
import { createDeliverable, importDeliverables } from "@/server/delivery/registers";
import { Flash, ImportBox, Pill, ProgramTabs } from "@/components/delivery/ui";
import { DelFields } from "@/components/delivery/DelForm";
import { getOptions } from "@/server/masters/options";

type SP = { ms?: string; signoff?: string; e?: string; ok?: string };

export default async function DeliverablesPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "deliverables");
  const milestones = await db.milestone.findMany({ where: { programId: program.id }, include: { stream: true }, orderBy: [{ due: "asc" }, { code: "asc" }] });
  const all = await db.deliverable.findMany({
    where: { OR: [{ programId: program.id }, { stream: { programId: program.id } }] },
    include: { milestone: { include: { stream: true } }, evidenceDoc: true }, orderBy: [{ milestone: { due: "asc" } }, { id: "asc" }],
  });
  const shown = all.filter((d) => (!sp.ms || d.milestoneId === sp.ms) && (!sp.signoff || (sp.signoff === "pending" ? !d.customerSignoff : d.customerSignoff === sp.signoff)));
  const groups = new Map<string, typeof shown>();
  for (const d of shown) {
    const k = d.milestone ? `${d.milestone.stream?.name ?? "Program"} · ${d.milestone.code} ${d.milestone.name}` : "No Milestone";
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  return (
    <>
      <ProgramTabs program={program} may={may} on="deliverables" />
      <div className="bar-head">
        <h1>Deliverables</h1>
        {may.deliverable.edit && <ImportBox action={importDeliverables} programId={program.id} kind="deliverables" label="deliverables" />}
      </div>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="tiles">
        <div className="tile"><label>Deliverables</label><b>{all.length}</b><span>{all.filter((d) => d.buildStatus === "Delivered").length} delivered</span></div>
        <Link className="tile" href="?signoff=pending"><label>Awaiting Sign-off</label><b>{all.filter((d) => !d.customerSignoff).length}</b><span>no customer decision yet</span></Link>
        <Link className="tile" href="?signoff=Accepted"><label>Accepted</label><b>{all.filter((d) => d.customerSignoff === "Accepted").length}</b><span>signed off</span></Link>
        <Link className="tile" href="?signoff=Rejected"><label>Rejected</label><b>{all.filter((d) => d.customerSignoff === "Rejected").length}</b><span>needs rework</span></Link>
      </div>
      <section className="widget">
        <form className="filters">
          <select name="ms" defaultValue={sp.ms ?? ""} aria-label="Milestone"><option value="">All Milestones</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.stream?.name ?? "Program"} · {m.code}</option>)}</select>
          <select name="signoff" defaultValue={sp.signoff ?? ""} aria-label="Sign-off"><option value="">Any Sign-off</option><option value="pending">Awaiting</option><option>Accepted</option><option>Rejected</option></select>
          <button className="btn">Filter</button>{(sp.ms || sp.signoff) && <Link href="?">Clear</Link>}
        </form>
        <table>
          <thead><tr><th>Deliverable</th><th>Owner</th><th>Due</th><th>Build Status</th><th>Customer Sign-off</th><th>Evidence</th></tr></thead>
          <tbody>
            {[...groups.entries()].map(([k, list]) => [
              <tr key={k} className="group"><td colSpan={6}><b>{k}</b> <span className="muted small">· {list.length}</span></td></tr>,
              ...list.map((d) => (
                <tr key={d.id}>
                  <td className="indent"><Link href={`/programs/${program.code}/deliverables/${encodeURIComponent(d.id)}`}>{d.title}</Link></td>
                  <td>{d.ownerName ?? "–"}</td><td>{formatDate(d.due ?? d.milestone?.due) || "–"}</td>
                  <td><Pill s={d.buildStatus} /></td>
                  <td>{d.customerSignoff ? <Pill s={d.customerSignoff} tone={d.customerSignoff === "Accepted" ? "done" : "late"} /> : <span className="muted">Awaiting</span>}</td>
                  <td>{d.evidenceDoc ? <Link href={`/programs/${program.code}/documents?doc=${d.evidenceDoc.id}`}>{d.evidenceDoc.ref}</Link> : d.evidence ?? "–"}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
        {!shown.length && <p className="muted">No deliverables.</p>}
      </section>
      {may.deliverable.edit && (
        <details className="widget">
          <summary className="btn primary">Add Deliverable</summary>
          <form action={createDeliverable} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="programId" value={program.id} />
            <DelFields milestones={milestones} buildStatuses={await getOptions("buildStatus")} />
            <div><button className="btn primary">Add</button></div>
          </form>
        </details>
      )}
    </>
  );
}
