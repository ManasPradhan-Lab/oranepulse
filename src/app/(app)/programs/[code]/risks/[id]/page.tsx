import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { riskScores } from "@/lib/delivery";
import { programPage } from "@/server/delivery/context";
import { notesOf } from "@/server/delivery/log";
import { addNote } from "@/server/delivery/notes";
import { updateRisk } from "@/server/delivery/registers";
import { Flash, NotesPanel, Pill, ProgramTabs } from "@/components/delivery/ui";
import { RiskFields } from "@/components/delivery/RiskForm";

export default async function RiskPage({ params, searchParams }: { params: Promise<{ code: string; id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { code, id } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "risks");
  const r = await db.risk.findUnique({ where: { id: decodeURIComponent(id) } });
  if (!r || r.programId !== program.id) notFound();
  const notes = await notesOf("RISK", r.id);
  const [l, i] = riskScores(r);
  return (
    <>
      <ProgramTabs program={program} may={may} on="risks" />
      <div className="crumbs"><Link href={`/programs/${program.code}/risks`}>Risks</Link> › {r.ref}</div>
      <h1>{r.ref} <Pill s={r.severity} tone={r.severity === "High" ? "late" : r.severity === "Medium" ? "risk" : "todo"} /> <Pill s={r.status} /></h1>
      <p style={{ margin: "4px 0" }}>{r.title}</p>
      <Flash e={sp.e} ok={sp.ok} />
      <section className="widget">
        <dl className="kv">
          <dt>Likelihood × Impact</dt><dd>{l} × {i} = {l * i}</dd>
          <dt>Area / Module</dt><dd>{[r.area, r.module].filter(Boolean).join(" · ") || "–"}</dd>
          <dt>Owner</dt><dd>{r.ownerName ?? "–"}</dd>
          <dt>Mitigation Due</dt><dd>{formatDate(r.dueDate) || "–"}</dd>
          <dt>Impact</dt><dd className="pre">{r.impact ?? "–"}</dd>
          <dt>Mitigation</dt><dd className="pre">{r.mitigation ?? "–"}</dd>
          {r.closedOn && <><dt>Closed</dt><dd>{formatDate(r.closedOn)}</dd></>}
        </dl>
      </section>
      <NotesPanel notes={notes} action={addNote} hidden={{ entity: "RISK", entityId: r.id }} canAdd={may.risk.edit} />
      {may.risk.edit && (
        <details className="widget">
          <summary className="btn">Edit Risk</summary>
          <form action={updateRisk} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={r.id} />
            <RiskFields r={r} />
            <div><button className="btn primary">Save</button></div>
          </form>
        </details>
      )}
    </>
  );
}
