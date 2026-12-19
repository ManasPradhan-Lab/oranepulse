import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { programPage } from "@/server/delivery/context";
import { ACCEPT } from "@/server/delivery/docstore";
import { notesOf } from "@/server/delivery/log";
import { addNote } from "@/server/delivery/notes";
import { signOffDeliverable, updateDeliverable, uploadEvidence } from "@/server/delivery/registers";
import { Flash, NotesPanel, Pill, ProgramTabs } from "@/components/delivery/ui";
import { DelFields } from "@/components/delivery/DelForm";
import { getOptions } from "@/server/masters/options";

export default async function DeliverablePage({ params, searchParams }: { params: Promise<{ code: string; id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { code, id } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "deliverables");
  const d = await db.deliverable.findUnique({
    where: { id: decodeURIComponent(id) },
    include: { stream: true, milestone: { include: { stream: true } }, evidenceDoc: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } }, signedOffBy: { select: { name: true } } },
  });
  if (!d || (d.programId ?? d.stream?.programId) !== program.id) notFound();
  const [notes, milestones] = await Promise.all([
    notesOf("DELIVERABLE", d.id),
    db.milestone.findMany({ where: { programId: program.id }, include: { stream: true }, orderBy: [{ due: "asc" }, { code: "asc" }] }),
  ]);
  const ev = d.evidenceDoc?.versions[0];
  return (
    <>
      <ProgramTabs program={program} may={may} on="deliverables" />
      <div className="crumbs"><Link href={`/programs/${program.code}/deliverables`}>Deliverables</Link> › {d.id}</div>
      <h1>{d.title} <Pill s={d.buildStatus} />{d.customerSignoff && <Pill s={d.customerSignoff} tone={d.customerSignoff === "Accepted" ? "done" : "late"} />}</h1>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="cols">
        <section className="widget">
          <dl className="kv">
            <dt>Milestone</dt><dd>{d.milestone ? `${d.milestone.stream?.name ?? "Program"} · ${d.milestone.code} ${d.milestone.name} (due ${formatDate(d.milestone.due) || "–"})` : "–"}</dd>
            <dt>Owner</dt><dd>{d.ownerName ?? "–"}</dd><dt>Due</dt><dd>{formatDate(d.due) || "–"}</dd>
            <dt>Plan Link</dt><dd>{d.planLink ?? "–"}</dd>
            <dt>Sign-off</dt><dd>{d.customerSignoff ? `${d.customerSignoff} ${formatDate(d.signedOffAt)} by ${d.signedOffBy?.name ?? "–"}` : "Awaiting customer"}</dd>
          </dl>
          {may.deliverable.approve && (
            <form action={signOffDeliverable} className="form-row" style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={d.id} />
              <input name="comment" placeholder="Comment (required to reject)" maxLength={500} style={{ flex: 1 }} />
              {d.customerSignoff !== "Accepted" && <button className="btn primary" name="decision" value="Accepted">Accept</button>}
              {d.customerSignoff !== "Rejected" && <button className="btn" name="decision" value="Rejected">Reject</button>}
              {d.customerSignoff && <button className="btn" name="decision" value="Withdraw">Withdraw Sign-off</button>}
            </form>
          )}
        </section>
        <section className="widget">
          <header>Evidence</header>
          {d.evidenceDoc ? <p><Link href={`/programs/${program.code}/documents?doc=${d.evidenceDoc.id}`}>{d.evidenceDoc.ref} · v{d.evidenceDoc.currentVersion} {ev?.fileName}</Link></p>
            : <p className="muted">{d.evidence ?? "No evidence uploaded."}</p>}
          {may.deliverable.edit && (
            <form action={uploadEvidence} className="stack">
              <input type="hidden" name="id" value={d.id} />
              <input type="file" name="file" accept={ACCEPT} required />
              <div><button className="btn">{d.evidenceDoc ? "Upload New Version" : "Upload Evidence"}</button></div>
            </form>
          )}
        </section>
      </div>
      <NotesPanel notes={notes} action={addNote} hidden={{ entity: "DELIVERABLE", entityId: d.id }} canAdd={may.deliverable.edit || may.deliverable.approve} />
      {may.deliverable.edit && (
        <details className="widget">
          <summary className="btn">Edit Deliverable</summary>
          <form action={updateDeliverable} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={d.id} />
            <DelFields d={d} milestones={milestones} buildStatuses={await getOptions("buildStatus")} />
            <div><button className="btn primary">Save</button></div>
          </form>
        </details>
      )}
    </>
  );
}
