// Open Items and Decisions: questions waiting for an answer, and the decision log.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { isClosedStatus } from "@/lib/delivery";
import { programPage } from "@/server/delivery/context";
import { createOpenItem, importOpenItems } from "@/server/delivery/registers";
import { Flash, ImportBox, Pill, ProgramTabs } from "@/components/delivery/ui";
import { ItemFields } from "@/components/delivery/ItemForm";

type SP = { view?: string; q?: string; e?: string; ok?: string };

export default async function DecisionsPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "decisions");
  const all = await db.openItem.findMany({ where: { programId: program.id }, orderBy: [{ createdAt: "asc" }, { ref: "asc" }] });
  const isOpen = (o: (typeof all)[number]) => !o.decision && !isClosedStatus(o.status) && !/decided/i.test(o.status);
  const view = sp.view ?? "open";
  const q = sp.q?.toLowerCase().trim();
  const shown = all.filter((o) => (view === "all" || (view === "open" ? isOpen(o) : !!o.decision || /decided/i.test(o.status))) &&
    (!q || [o.ref, o.title, o.owner, o.area, o.linkedGapCode, o.decision].some((x) => x?.toLowerCase().includes(q))));
  const gaps = await db.gap.findMany({ where: { gapCode: { in: all.map((o) => o.linkedGapCode).filter(Boolean) as string[] }, frd: { module: { stream: { programId: program.id } } } }, select: { id: true, gapCode: true } });
  const gapId = (c: string | null) => gaps.find((g) => g.gapCode === c)?.id;

  return (
    <>
      <ProgramTabs program={program} may={may} on="decisions" />
      <div className="bar-head">
        <h1>Open Items and Decisions</h1>
        {may.decision.edit && <ImportBox action={importOpenItems} programId={program.id} kind="decisions" label="open items and decisions" />}
      </div>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="tiles">
        <Link className="tile" href="?view=open"><label>Open Items</label><b>{all.filter(isOpen).length}</b><span>waiting for an answer</span></Link>
        <Link className="tile" href="?view=decided"><label>Decisions</label><b>{all.filter((o) => o.decision || /decided/i.test(o.status)).length}</b><span>in the decision log</span></Link>
        <div className="tile"><label>Overdue</label><b>{all.filter((o) => isOpen(o) && o.dueDate && o.dueDate < (program.reportDate ?? new Date())).length}</b><span>past the needed-by date</span></div>
      </div>
      <section className="widget">
        <nav className="tabs" style={{ marginBottom: 8 }}>
          {[["open", "Open"], ["decided", "Decision Log"], ["all", "All"]].map(([k, l]) => <Link key={k} href={`?view=${k}`} className={view === k ? "on" : ""}>{l}</Link>)}
        </nav>
        <form className="filters"><input type="hidden" name="view" value={view} /><input name="q" defaultValue={sp.q} placeholder="Search" aria-label="Search" /><button className="btn">Filter</button></form>
        <table>
          <thead><tr><th>ID</th><th>Item</th><th>Area</th><th>Owner</th><th>Needed By</th><th>Gap</th>{view !== "open" && <th>Decision</th>}<th>Status</th></tr></thead>
          <tbody>
            {shown.map((o) => (
              <tr key={o.id}>
                <td><Link href={`/programs/${program.code}/decisions/${encodeURIComponent(o.id)}`}><b>{o.ref ?? "Item"}</b></Link></td>
                <td>{o.title.length > 100 ? o.title.slice(0, 100) + "…" : o.title}</td><td>{o.area}</td><td>{o.owner ?? "–"}</td>
                <td>{o.dueDate ? formatDate(o.dueDate) : o.neededBy ?? "–"}</td>
                <td>{o.linkedGapCode && (gapId(o.linkedGapCode) && may.req.view ? <Link href={`/programs/${program.code}/requirements/${encodeURIComponent(gapId(o.linkedGapCode)!)}`}>{o.linkedGapCode}</Link> : o.linkedGapCode)}</td>
                {view !== "open" && <td>{o.decision ? `${o.decision.slice(0, 80)}${o.decision.length > 80 ? "…" : ""} (${o.decidedBy ?? ""}, ${formatDate(o.decidedOn)})` : ""}</td>}
                <td><Pill s={o.status} tone={o.decision ? "sign" : undefined} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="muted">Nothing here.</p>}
      </section>
      {may.decision.edit && (
        <details className="widget">
          <summary className="btn primary">Raise Open Item</summary>
          <form action={createOpenItem} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="programId" value={program.id} />
            <ItemFields />
            <div><button className="btn primary">Raise</button></div>
          </form>
        </details>
      )}
    </>
  );
}
