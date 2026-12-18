// Requirements: FRDs per module (signed PDF + preview) and their Gaps, with the stage pipeline.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { GAP_STAGES, gapProgress, isSignedOff, stageIndex, stageLabel } from "@/lib/delivery";
import { pct } from "@/lib/progress";
import { programPage } from "@/server/delivery/context";
import { ACCEPT } from "@/server/delivery/docstore";
import { createFrd, createGap, importGaps, updateFrd, uploadFrdFile } from "@/server/delivery/requirements";
import { Flash, ImportBox, ProgramTabs } from "@/components/delivery/ui";
import { DateInput } from "@/components/DateInput";

type SP = { frd?: string; stage?: string; q?: string; e?: string; ok?: string };
const FRD_STATUS: Record<string, string> = { DRAFT: "Draft", IN_REVIEW: "In Review", SIGNED: "Customer Signed" };

export default async function RequirementsPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may } = await programPage(code, "requirements");
  const modules = await db.module.findMany({ where: { stream: { programId: program.id } }, orderBy: { code: "asc" } });
  const frds = await db.frd.findMany({
    where: { module: { stream: { programId: program.id } } },
    include: { module: true, gaps: { select: { stage: true } }, document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } },
    orderBy: [{ module: { code: "asc" } }, { ref: "asc" }],
  });
  const frd = frds.find((f) => f.id === sp.frd) ?? null;
  const allGaps = frds.flatMap((f) => f.gaps);
  const gaps = await db.gap.findMany({
    where: {
      frd: frd ? { id: frd.id } : { module: { stream: { programId: program.id } } },
      ...(sp.stage ? { stage: sp.stage } : {}),
      ...(sp.q ? { OR: [{ gapCode: { contains: sp.q, mode: "insensitive" } }, { title: { contains: sp.q, mode: "insensitive" } }, { owner: { contains: sp.q, mode: "insensitive" } }] } : {}),
    },
    include: { milestone: true, frd: { include: { module: true } }, tasks: { include: { task: { select: { pctComplete: true, kind: true } } } } },
    orderBy: { gapCode: "asc" },
  });
  const milestones = await db.milestone.findMany({ where: { programId: program.id }, orderBy: [{ streamId: "asc" }, { code: "asc" }], include: { stream: true } });
  const stageCount = (s: string) => (frd ? frd.gaps : allGaps).filter((g) => g.stage === s).length;
  const doc = frd?.document?.versions[0];
  const base = frd ? `?frd=${frd.id}&` : "?";

  return (
    <>
      <ProgramTabs program={program} may={may} on="requirements" />
      <div className="bar-head">
        <h1>Requirements</h1>
        {may.req.edit && <ImportBox action={importGaps} programId={program.id} kind="gaps" label="Gaps (one row per Gap ID)" />}
      </div>
      <p className="muted small">Each module has a customer-signed FRD. Its Gap IDs carry the lifecycle from requirement to sign-off and documents.</p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="tiles">
        <div className="tile"><label>FRDs</label><b>{frds.length}</b><span>{frds.filter((f) => f.status === "SIGNED").length} customer signed</span></div>
        <div className="tile"><label>Gaps</label><b>{allGaps.length}</b><span>{allGaps.filter((g) => g.stage === "NOT_STARTED").length} not started</span></div>
        <div className="tile"><label>In UAT</label><b>{allGaps.filter((g) => g.stage === "IN_UAT").length}</b><span>Waiting for sign-off</span></div>
        <div className="tile"><label>Signed Off</label><b>{allGaps.filter((g) => isSignedOff(g.stage)).length}</b><span>{allGaps.length ? pct(allGaps.filter((g) => isSignedOff(g.stage)).length / allGaps.length) : "–"} of Gaps</span></div>
      </div>

      <div className="split">
        <section className="widget">
          <header>FRDs</header>
          <div className="list-nav">
            <Link href="?" className={!frd ? "on" : ""}><b>All Gaps</b><small>{allGaps.length} Gaps</small></Link>
            {frds.map((f) => (
              <Link key={f.id} href={`?frd=${f.id}`} className={frd?.id === f.id ? "on" : ""}>
                <b>{f.ref ?? f.id}</b><small>{f.module.name} · {f.gaps.length} Gaps · {f.gaps.filter((g) => isSignedOff(g.stage)).length} signed off</small>
              </Link>
            ))}
          </div>
          {may.req.edit && (
            <details style={{ marginTop: 10 }}>
              <summary className="btn sm">New FRD</summary>
              <form action={createFrd} className="stack" style={{ marginTop: 8 }}>
                <input type="hidden" name="programId" value={program.id} />
                <label className="fld">Module<select name="moduleId" required>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
                <label className="fld">Title<input name="title" required maxLength={200} placeholder="PS functional requirements" /></label>
                <label className="fld">Version<input name="version" maxLength={20} placeholder="1.0" /></label>
                <div><button className="btn primary">Create FRD</button></div>
              </form>
            </details>
          )}
        </section>

        <div>
          {frd && (
            <section className="widget">
              <header style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {frd.ref} · {frd.title}
                <span className={`loz ${frd.status === "SIGNED" ? "done" : frd.status === "IN_REVIEW" ? "prog" : ""}`}>{FRD_STATUS[frd.status]}</span>
              </header>
              <p className="muted small">
                {frd.module.name}{frd.version ? ` · Version ${frd.version}` : ""}
                {frd.signedOn ? ` · Signed ${formatDate(frd.signedOn)}${frd.signedBy ? ` by ${frd.signedBy}` : ""}` : ""}
                {frd.document && <> · <Link href={`/programs/${program.code}/documents?doc=${frd.document.id}`}>{frd.document.ref} in Documents</Link></>}
              </p>
              {doc?.mime === "application/pdf" && <iframe className="preview" src={`/api/documents/${doc.id}?inline=1`} title={`${frd.ref} PDF`} />}
              {doc && doc.mime !== "application/pdf" && <p><a className="btn" href={`/api/documents/${doc.id}`}>Download {doc.fileName}</a></p>}
              {!doc && <p className="muted">No FRD file uploaded yet.</p>}
              {(may.req.edit || may.req.approve) && (
                <div className="cols" style={{ marginTop: 10 }}>
                  {may.req.edit && (
                    <form action={uploadFrdFile} className="stack">
                      <b>{doc ? `Upload Version ${frd.document!.currentVersion + 1}` : "Upload FRD (PDF)"}</b>
                      <input type="hidden" name="frdId" value={frd.id} />
                      <input type="file" name="file" accept={ACCEPT} required />
                      <input name="note" placeholder="What changed (optional)" maxLength={300} />
                      <div><button className="btn primary">Upload</button></div>
                    </form>
                  )}
                  <form action={updateFrd} className="stack">
                    <b>FRD Details</b>
                    <input type="hidden" name="id" value={frd.id} />
                    <label className="fld">Title<input name="title" defaultValue={frd.title} required maxLength={200} readOnly={!may.req.edit} /></label>
                    <div className="form-row">
                      <label className="fld">Version<input name="version" defaultValue={frd.version ?? ""} maxLength={20} style={{ width: 80 }} readOnly={!may.req.edit} /></label>
                      <label className="fld">Status<select name="status" defaultValue={frd.status}>
                        {Object.entries(FRD_STATUS).filter(([k]) => may.req.approve || k !== "SIGNED" || frd.status === "SIGNED").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select></label>
                    </div>
                    <div className="form-row">
                      <label className="fld">Signed By<input name="signedBy" defaultValue={frd.signedBy ?? ""} maxLength={120} /></label>
                      <DateInput name="signedOn" label="Signed On " defaultValue={frd.signedOn} />
                    </div>
                    <div><button className="btn">Save FRD</button></div>
                  </form>
                </div>
              )}
            </section>
          )}

          <section className="widget">
            <header>{frd ? `Gaps in ${frd.ref}` : "All Gaps"} ({gaps.length})</header>
            <div className="stepper">
              {GAP_STAGES.map((s) => (
                <span key={s.code} className={sp.stage === s.code ? "c" : ""}>
                  <Link href={`${base}stage=${s.code}`} style={{ color: "inherit" }}>{s.label} · {stageCount(s.code)}</Link>
                </span>
              ))}
            </div>
            <form className="filters">
              {frd && <input type="hidden" name="frd" value={frd.id} />}
              <input name="q" defaultValue={sp.q} placeholder="Gap ID, requirement or owner" aria-label="Search Gaps" />
              <select name="stage" defaultValue={sp.stage ?? ""} aria-label="Stage"><option value="">All Stages</option>{GAP_STAGES.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</select>
              <button className="btn">Filter</button>
              {(sp.q || sp.stage) && <Link href={frd ? `?frd=${frd.id}` : "?"}>Clear</Link>}
            </form>
            <table>
              <thead><tr><th>Gap ID</th><th>Requirement</th>{!frd && <th>Module</th>}<th>Stage</th><th>Owner</th><th>Milestone</th><th>Due</th><th>Progress</th></tr></thead>
              <tbody>
                {gaps.map((g) => {
                  const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
                  return (
                    <tr key={g.id}>
                      <td><Link href={`/programs/${program.code}/requirements/${encodeURIComponent(g.id)}`}><b>{g.gapCode}</b></Link></td>
                      <td>{g.title.length > 110 ? g.title.slice(0, 110) + "…" : g.title}</td>
                      {!frd && <td>{g.frd.module.code}</td>}
                      <td><span className={`loz ${isSignedOff(g.stage) ? "done" : stageIndex(g.stage) >= 1 ? "prog" : ""}`}>{stageLabel(g.stage)}</span></td>
                      <td>{g.owner ?? "–"}</td><td>{g.milestone?.code ?? "–"}</td><td>{formatDate(g.due) || "–"}</td>
                      <td>{pct(gapProgress(g.stage, leaf))}{leaf.length ? <span className="muted small"> · {leaf.length} tasks</span> : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!gaps.length && <p className="muted">No Gaps{sp.stage || sp.q ? " match the filter" : " yet. Import the customer's FRD register or add one below"}.</p>}
            {may.req.edit && frds.length > 0 && (
              <details style={{ marginTop: 10 }}>
                <summary className="btn">New Gap</summary>
                <form action={createGap} className="grid2" style={{ marginTop: 10 }}>
                  <label>FRD<select name="frdId" defaultValue={frd?.id}>{frds.map((f) => <option key={f.id} value={f.id}>{f.ref} · {f.module.code}</option>)}</select></label>
                  <label>Gap ID<input name="gapCode" required maxLength={40} placeholder="FG-PS-001" /></label>
                  <label className="wide">Requirement<input name="title" required maxLength={500} /></label>
                  <label>Owner<input name="owner" maxLength={120} /></label>
                  <label>Gap Type<input name="gapType" maxLength={60} placeholder="Enhancement, Report …" /></label>
                  <label>Priority<select name="priority" defaultValue=""><option value="">–</option><option>High</option><option>Medium</option><option>Low</option></select></label>
                  <label>Milestone<select name="milestoneId" defaultValue=""><option value="">–</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.stream?.name ?? "Program"} · {m.code} {m.name}</option>)}</select></label>
                  <span className="fld"><DateInput name="due" label="Due " /></span>
                  <label className="wide">Detail<textarea name="detail" rows={3} maxLength={4000} /></label>
                  <div><button className="btn primary">Create Gap</button></div>
                </form>
              </details>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
