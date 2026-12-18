import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { programPage } from "@/server/delivery/context";
import { notesOf } from "@/server/delivery/log";
import { addNote } from "@/server/delivery/notes";
import { recordDecision, updateOpenItem } from "@/server/delivery/registers";
import { Flash, NotesPanel, Pill, ProgramTabs } from "@/components/delivery/ui";
import { ItemFields } from "@/components/delivery/ItemForm";
import { DateInput } from "@/components/DateInput";

export default async function DecisionPage({ params, searchParams }: { params: Promise<{ code: string; id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { code, id } = await params;
  const sp = await searchParams;
  const { program, may, user } = await programPage(code, "decisions");
  const o = await db.openItem.findUnique({ where: { id: decodeURIComponent(id) } });
  if (!o || o.programId !== program.id) notFound();
  const notes = await notesOf("OPEN_ITEM", o.id);
  return (
    <>
      <ProgramTabs program={program} may={may} on="decisions" />
      <div className="crumbs"><Link href={`/programs/${program.code}/decisions`}>Open Items and Decisions</Link> › {o.ref ?? "Item"}</div>
      <h1>{o.ref ?? "Item"} <span className="loz">{o.kind === "DECISION" ? "Decision" : "Open Item"}</span> <Pill s={o.status} /></h1>
      <p style={{ margin: "4px 0" }}>{o.title}</p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="cols">
        <section className="widget">
          <dl className="kv">
            <dt>Area</dt><dd>{o.area ?? "–"}</dd><dt>Owner</dt><dd>{o.owner ?? "–"}</dd>
            <dt>Needed By</dt><dd>{[formatDate(o.dueDate), o.neededBy].filter(Boolean).join(" · ") || "–"}</dd>
            <dt>Linked Gap</dt><dd>{o.linkedGapCode ?? "–"}</dd><dt>Impact</dt><dd className="pre">{o.impact ?? "–"}</dd>
            <dt>Raised</dt><dd>{formatDate(o.createdAt)}</dd>
          </dl>
        </section>
        <section className="widget">
          <header>Decision</header>
          {o.decision ? <><p className="pre">{o.decision}</p><p className="muted small">Decided by {o.decidedBy ?? "–"} on {formatDate(o.decidedOn) || "–"}</p></> : <p className="muted">Not decided yet.</p>}
          {may.decision.edit && (
            <form action={recordDecision} className="stack">
              <input type="hidden" name="id" value={o.id} />
              <textarea name="decision" rows={3} required maxLength={2000} defaultValue={o.decision ?? ""} placeholder="What was decided" aria-label="Decision" />
              <div className="form-row">
                <label className="fld">Decided By<input name="decidedBy" required maxLength={120} defaultValue={o.decidedBy ?? user.name} /></label>
                <DateInput name="decidedOn" label="Decided On " defaultValue={o.decidedOn} />
              </div>
              <div><button className="btn primary">{o.decision ? "Update Decision" : "Record Decision"}</button></div>
            </form>
          )}
        </section>
      </div>
      <NotesPanel notes={notes} action={addNote} hidden={{ entity: "OPEN_ITEM", entityId: o.id }} canAdd={may.decision.edit} />
      {may.decision.edit && (
        <details className="widget">
          <summary className="btn">Edit Item</summary>
          <form action={updateOpenItem} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={o.id} />
            <ItemFields o={o} />
            <div><button className="btn primary">Save</button></div>
          </form>
        </details>
      )}
    </>
  );
}
