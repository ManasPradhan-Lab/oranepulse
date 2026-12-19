// One Gap: lifecycle stepper, sign-off, solution / sign-off / training documents, linked tasks and dependencies, log.
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { GAP_STAGES, GAP_STAGE_CODES, depTitle, gapProgress, isSignedOff, stageIndex, stageLabel, stageMoveAllowed } from "@/lib/delivery";
import { pct } from "@/lib/progress";
import { programPage } from "@/server/delivery/context";
import { ACCEPT } from "@/server/delivery/docstore";
import { notesOf } from "@/server/delivery/log";
import { addNote } from "@/server/delivery/notes";
import { linkGapTask, moveGapStage, unlinkGapTask, updateGap, uploadGapDoc } from "@/server/delivery/requirements";
import { Flash, NotesPanel, ProgramTabs } from "@/components/delivery/ui";
import { TaskPicker } from "@/components/delivery/TaskPicker";
import { DateInput } from "@/components/DateInput";
import { Lozenge } from "@/components/Shell";

const DOCS = [["SOLUTION", "Solution Document", 2], ["SIGNOFF", "Customer Sign-off", 6], ["TRAINING", "Training Document", 7]] as const;

export default async function GapPage({ params, searchParams }: { params: Promise<{ code: string; gapId: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { code, gapId } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "requirements");
  const g = await db.gap.findUnique({
    where: { id: decodeURIComponent(gapId) },
    include: {
      frd: { include: { module: { include: { stream: true } } } }, milestone: true, signedOffBy: { select: { name: true } },
      tasks: { include: { task: { include: { module: true } } } },
    },
  });
  if (!g || g.frd.module.stream.programId !== program.id) notFound();
  const [docs, deps, items, notes, milestones] = await Promise.all([
    db.document.findMany({ where: { programId: program.id, linkedType: "GAP", linkedId: g.id }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } }),
    db.dependency.findMany({ where: { programId: program.id, linkedGapCodes: { has: g.gapCode } }, orderBy: { ref: "asc" } }),
    db.openItem.findMany({ where: { programId: program.id, linkedGapCode: g.gapCode } }),
    notesOf("GAP", g.id),
    db.milestone.findMany({ where: { programId: program.id }, include: { stream: true }, orderBy: [{ streamId: "asc" }, { code: "asc" }] }),
  ]);
  const srcDocs = may.req.edit ? await db.document.findMany({ where: { programId: program.id, vault: "PROJECT" }, select: { id: true, ref: true, title: true, versions: { orderBy: { version: "desc" }, take: 1, select: { fileName: true } } }, orderBy: { updatedAt: "desc" } }) : [];
  const i = stageIndex(g.stage);
  const prev = GAP_STAGE_CODES[i - 1], next = GAP_STAGE_CODES[i + 1];
  const rights = { edit: may.req.edit, approve: may.req.approve };
  const canPrev = prev && !stageMoveAllowed(g.stage, prev, rights);
  const canNext = next && !stageMoveAllowed(g.stage, next, rights);
  const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
  const doc = (k: string) => docs.find((d) => d.kind === k);

  return (
    <>
      <ProgramTabs program={program} may={may} on="requirements" />
      <div className="crumbs"><Link href={`/programs/${program.code}/requirements?frd=${g.frd.id}`}>{g.frd.ref ?? g.frd.id}</Link> › {g.gapCode}</div>
      <h1>{g.gapCode} <span className={`loz ${isSignedOff(g.stage) ? "done" : i >= 1 ? "prog" : ""}`}>{stageLabel(g.stage)}</span>{g.priority && <span className="loz risk">{g.priority}</span>}</h1>
      <p style={{ margin: "4px 0" }}>{g.title}</p>
      <p className="muted small">
        {g.frd.module.name} · Owner {g.owner ?? "not set"} · {g.milestone ? `${g.milestone.code} ${g.milestone.name}` : "No milestone"}
        {g.due ? ` · Due ${formatDate(g.due)}` : ""} · {pct(gapProgress(g.stage, leaf))} done
        {g.sourceStatus ? ` · Register status “${g.sourceStatus}”` : ""}
        {g.sourceDocId ? <> · Source <Link href={`/programs/${program.code}/documents?doc=${g.sourceDocId}`}>{g.sourceDoc ?? "document"}</Link></> : g.sourceDoc ? ` · Source ${g.sourceDoc}` : ""}
      </p>
      <Flash e={sp.e} ok={sp.ok} />

      <section className="widget">
        <header>Lifecycle</header>
        <div className="stepper">{GAP_STAGES.map((s, k) => <span key={s.code} className={k < i ? "d" : k === i ? "c" : ""}>{s.label}</span>)}</div>
        {g.signedOffAt && <p className="small">Signed off {formatDate(g.signedOffAt)} by {g.signedOffBy?.name ?? "–"}{g.signoffComment ? `: “${g.signoffComment}”` : ""}</p>}
        {(canPrev || canNext) && (
          <form action={moveGapStage} className="form-row">
            <input type="hidden" name="id" value={g.id} />
            <input name="comment" placeholder={next === "SIGNED_OFF" ? "Sign-off comment (e.g. approved in UAT, email of 18 Dec)" : "Comment (optional)"} maxLength={500} style={{ flex: 1, minWidth: 220 }} />
            {canPrev && <button className="btn" name="to" value={prev}>Back to {stageLabel(prev)}</button>}
            {canNext && <button className="btn primary" name="to" value={next}>{next === "SIGNED_OFF" ? "Sign Off" : `Move to ${stageLabel(next)}`}</button>}
          </form>
        )}
        {next === "SIGNED_OFF" && !may.req.approve && <p className="muted small">Sign-off is done by the Customer Sponsor, CPM or Program Manager.</p>}

        <div className="doccards">
          {DOCS.map(([k, label, needAt]) => {
            const d = doc(k);
            const v = d?.versions[0];
            const canUp = k === "SIGNOFF" ? may.req.approve || may.req.edit : may.req.edit;
            return (
              <div className="doccard" key={k}>
                <label>{label}</label>
                {d ? <><Link href={`/programs/${program.code}/documents?doc=${d.id}`}><b>v{d.currentVersion}</b> {v?.fileName}</Link><div className="muted small">{formatDate(v?.uploadedAt)}</div></>
                  : <b className={i >= needAt ? "err" : "muted"}>{i >= needAt ? "Missing" : "Not Yet"}</b>}
                {canUp && (
                  <form action={uploadGapDoc} className="stack" style={{ marginTop: 6 }}>
                    <input type="hidden" name="gapId" value={g.id} /><input type="hidden" name="kind" value={k} />
                    <input type="file" name="file" accept={ACCEPT} required style={{ fontSize: 12 }} />
                    <div><button className="btn sm">{d ? "Upload New Version" : "Upload"}</button></div>
                  </form>
                )}
              </div>
            );
          })}
          <div className="doccard"><label>Plan Lines</label><b>{leaf.length ? `${leaf.filter((t) => t.pctComplete >= 1).length} of ${leaf.length} done` : "None linked"}</b></div>
        </div>
      </section>

      <div className="cols">
        <section className="widget">
          <header>Linked Tasks</header>
          <table>
            <tbody>
              {g.tasks.map(({ task: t }) => (
                <tr key={t.id}>
                  <td><Link href={`/tasks/${t.id}`}>{t.ref}</Link></td><td>{t.module.code} · {t.title}</td><td>{t.ownerName}</td><td>{pct(t.pctComplete)}</td><td><Lozenge s={t.status} /></td>
                  <td>{may.req.edit && <form action={unlinkGapTask}><input type="hidden" name="gapId" value={g.id} /><input type="hidden" name="taskId" value={t.id} /><button className="btn sm" title="Unlink">✕</button></form>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!g.tasks.length && <p className="muted">No task linked.</p>}
          {may.req.edit && (
            <form action={linkGapTask} className="form-row" style={{ marginTop: 8 }}>
              <input type="hidden" name="gapId" value={g.id} />
              <TaskPicker programId={program.id} />
              <button className="btn">Link Task</button>
            </form>
          )}
        </section>
        <section className="widget">
          <header>Waiting On (Dependencies)</header>
          <ul className="log">
            {deps.map((d) => (
              <li key={d.id}><Link href={`/programs/${program.code}/dependencies/${encodeURIComponent(d.id)}`}><b>{d.ref}</b></Link> {depTitle(d)} <span className={`loz ${d.status === "OPEN" ? "risk" : "done"}`}>{d.status}</span></li>
            ))}
          </ul>
          {!deps.length && <p className="muted">Nothing is blocking this Gap.</p>}
          {items.length > 0 && <>
            <header style={{ marginTop: 10 }}>Open Items and Decisions</header>
            <ul className="log">{items.map((o) => <li key={o.id}><Link href={`/programs/${program.code}/decisions/${encodeURIComponent(o.id)}`}>{o.ref ?? "Item"}</Link> {o.title} <span className="loz">{o.status}</span></li>)}</ul>
          </>}
        </section>
      </div>

      {may.req.edit && (
        <section className="widget">
          <header>Edit Gap</header>
          <form action={updateGap} className="grid2">
            <input type="hidden" name="id" value={g.id} />
            <label className="wide">Requirement<input name="title" defaultValue={g.title} required maxLength={500} /></label>
            <label>Owner<input name="owner" defaultValue={g.owner ?? ""} maxLength={120} /></label>
            <label>Gap Type<input name="gapType" defaultValue={g.gapType ?? ""} maxLength={60} /></label>
            <label>Priority<select name="priority" defaultValue={g.priority ?? ""}><option value="">–</option><option>High</option><option>Medium</option><option>Low</option></select></label>
            <label>Delivered By<input name="deliveredBy" defaultValue={g.deliveredBy ?? ""} maxLength={60} /></label>
            <label>Milestone<select name="milestoneId" defaultValue={g.milestoneId ?? ""}><option value="">–</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.stream?.name ?? "Program"} · {m.code} {m.name}</option>)}</select></label>
            <span className="fld"><DateInput name="due" label="Due " defaultValue={g.due} /></span>
            <label>Source Document<input name="sourceDoc" defaultValue={g.sourceDoc ?? ""} maxLength={300} list="gap-src-docs" placeholder="Type a file name from Documents" /></label>
            <datalist id="gap-src-docs">{srcDocs.map((d) => <option key={d.id} value={d.versions[0]?.fileName ?? d.title}>{d.ref ? `${d.ref} · ${d.title}` : d.title}</option>)}</datalist>
            <label>Area<input name="area" defaultValue={g.area ?? ""} maxLength={200} /></label>
            <label>Status (register)<input name="sourceStatus" defaultValue={g.sourceStatus ?? ""} maxLength={120} /></label>
            <label className="wide">AS-IS<textarea name="asIs" rows={2} defaultValue={g.asIs ?? ""} maxLength={4000} /></label>
            <label className="wide">TO-BE<textarea name="toBe" rows={2} defaultValue={g.toBe ?? ""} maxLength={4000} /></label>
            <label className="wide">Resolution<textarea name="resolution" rows={2} defaultValue={g.resolution ?? ""} maxLength={4000} /></label>
            <label className="wide">Detail<textarea name="detail" rows={3} defaultValue={g.detail ?? ""} maxLength={4000} /></label>
            <div><button className="btn primary">Save Gap</button></div>
          </form>
        </section>
      )}
      {!may.req.edit && g.detail && <section className="widget"><header>Detail</header><p className="pre">{g.detail}</p></section>}

      <NotesPanel notes={notes} action={addNote} hidden={{ entity: "GAP", entityId: g.id }} canAdd={may.req.edit || may.req.approve} title="History and Updates" />
    </>
  );
}
