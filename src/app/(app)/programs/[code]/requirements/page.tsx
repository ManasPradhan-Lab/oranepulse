// Requirements library (Manas, 19 Dec): laid out like a document library / SharePoint list.
// Left: FRDs by module. Middle: the Gap list. Right: a preview pane for the open FRD (PDF + quick Gap entry) or Gap
// (FRD → Gap → Solution IDs → tasks mapping), which pops out to full screen.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { GAP_STAGES, GAP_STAGE_CODES, SOLUTION_TYPES, gapProgress, isSignedOff, stageIndex, stageLabel, stageMoveAllowed } from "@/lib/delivery";
import { pct } from "@/lib/progress";
import { programPage } from "@/server/delivery/context";
import { ACCEPT } from "@/server/delivery/docstore";
import {
  addSolution, createFrd, createGap, deleteSolution, importGaps, linkFrdDocument, linkGapTask, moveGapStage, setSolutionDocument,
  setTaskSolution, splitGapTasks, unlinkGapTask, updateFrd, uploadFrdFile,
} from "@/server/delivery/requirements";
import { Flash, ImportBox, ProgramTabs } from "@/components/delivery/ui";
import { PopOut } from "@/components/delivery/PopOut";
import { TaskPicker } from "@/components/delivery/TaskPicker";
import { DateInput } from "@/components/DateInput";

type SP = { frd?: string; gap?: string; stage?: string; q?: string; e?: string; ok?: string; mod?: string };
const FRD_STATUS: Record<string, string> = { DRAFT: "Draft", IN_REVIEW: "In Review", SIGNED: "Customer Signed" };
const frdLoz = (s: string) => `loz ${s === "SIGNED" ? "done" : s === "IN_REVIEW" ? "prog" : ""}`;
const stageLoz = (s: string) => `loz ${isSignedOff(s) ? "done" : stageIndex(s) >= 1 ? "prog" : ""}`;

type Mod = { id: string; code: string; name: string };
type Ms = { id: string; code: string; name: string; stream: { name: string } | null };
type Doc = { id: string; ref: string | null; title: string; kind: string | null };
const docLabel = (d: Doc) => `${d.ref ? `${d.ref} · ` : ""}${d.title}${d.kind ? ` (${d.kind})` : ""}`;

/** The open Gap with what its pane shows. */
const gapInclude = {
  frd: { include: { module: true } }, milestone: true,
  solutions: { orderBy: { code: "asc" as const }, include: { document: { select: { id: true, ref: true, title: true } } } },
  tasks: { include: { task: { select: { id: true, ref: true, title: true, ownerName: true, pctComplete: true, kind: true } } } },
};
const loadGap = (id: string, programId: string) => db.gap.findFirst({ where: { id, frd: { module: { stream: { programId } } } }, include: gapInclude });
type GapSel = NonNullable<Awaited<ReturnType<typeof loadGap>>>;

function NewFrdForm({ programId, modules, moduleId, docs }: { programId: string; modules: Mod[]; moduleId?: string; docs: Doc[] }) {
  return (
    <form action={createFrd} className="req-form">
      <input type="hidden" name="programId" value={programId} />
      <label className="fld">Module<select name="moduleId" required defaultValue={moduleId}>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
      <label className="fld">FRD Title<input name="title" required maxLength={200} placeholder="e.g. PS functional requirements" /></label>
      <label className="fld">Version<input name="version" maxLength={20} placeholder="1.0" /></label>
      {docs.length > 0 && (
        <label className="fld">FRD Document (already in Documents)<select name="documentId" defaultValue=""><option value="">None yet, I will upload it</option>{docs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)}</select></label>
      )}
      <div><button className="btn primary">Create FRD</button></div>
    </form>
  );
}

function NewGapForm({ frds, frdId, milestones, ret, compact }: { frds: { id: string; ref: string | null; module: Mod }[]; frdId?: string; milestones: Ms[]; ret?: string; compact?: boolean }) {
  return (
    <form action={createGap} className="req-form two">
      {ret && <input type="hidden" name="ret" value={ret} />}
      {compact && frdId ? <input type="hidden" name="frdId" value={frdId} />
        : <label className="fld">FRD<select name="frdId" defaultValue={frdId}>{frds.map((f) => <option key={f.id} value={f.id}>{f.ref} · {f.module.name}</option>)}</select></label>}
      <label className="fld">Gap ID<input name="gapCode" required maxLength={40} placeholder="FG-PS-001" /></label>
      {compact && <label className="fld">Owner<input name="owner" maxLength={120} /></label>}
      <label className="fld wide">Requirement<input name="title" required maxLength={500} placeholder="What the customer needs, in one line" /></label>
      {!compact && <label className="fld">Owner<input name="owner" maxLength={120} /></label>}
      <label className="fld">Priority<select name="priority" defaultValue=""><option value="">–</option><option>High</option><option>Medium</option><option>Low</option></select></label>
      {!compact && <label className="fld">Gap Type<input name="gapType" maxLength={60} placeholder="Enhancement, Report …" /></label>}
      <label className="fld">Milestone<select name="milestoneId" defaultValue=""><option value="">–</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.stream?.name ?? "Program"} · {m.code} {m.name}</option>)}</select></label>
      {!compact && <span className="fld"><DateInput name="due" label="Due " /></span>}
      <label className="fld wide">Detail<textarea name="detail" rows={compact ? 2 : 3} maxLength={4000} placeholder="FRD section or page, notes" /></label>
      <div className="wide"><button className="btn primary">Create Gap</button></div>
    </form>
  );
}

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
  const gapSel = sp.gap ? await loadGap(sp.gap, program.id) : null; // the open Gap also opens its FRD
  const frd = frds.find((f) => f.id === (gapSel?.frdId ?? sp.frd)) ?? null;
  const allGaps = frds.flatMap((f) => f.gaps);
  const gaps = await db.gap.findMany({
    where: {
      frd: frd ? { id: frd.id } : { module: { stream: { programId: program.id } } },
      ...(sp.stage ? { stage: sp.stage } : {}),
      ...(sp.q ? { OR: [{ gapCode: { contains: sp.q, mode: "insensitive" } }, { title: { contains: sp.q, mode: "insensitive" } }, { owner: { contains: sp.q, mode: "insensitive" } }, { solutions: { some: { code: { contains: sp.q, mode: "insensitive" } } } }] } : {}),
    },
    include: { frd: { include: { module: true } }, solutions: { select: { code: true }, orderBy: { code: "asc" } }, tasks: { include: { task: { select: { pctComplete: true, kind: true } } } } },
    orderBy: { gapCode: "asc" },
  });
  const [milestones, docs] = await Promise.all([
    db.milestone.findMany({ where: { programId: program.id }, orderBy: [{ streamId: "asc" }, { code: "asc" }], include: { stream: true } }),
    may.req.edit ? db.document.findMany({ where: { programId: program.id, vault: "PROJECT" }, select: { id: true, ref: true, title: true, kind: true, frd: { select: { id: true } } }, orderBy: [{ kind: "asc" }, { ref: "asc" }] }) : [],
  ]);
  const freeDocs = docs.filter((d) => !d.frd); // a document is the file of one FRD only
  const scopeGaps = frd ? frd.gaps : allGaps;
  const stageCount = (s: string) => scopeGaps.filter((g) => g.stage === s).length;
  const doc = frd?.document?.versions[0];
  const url = (o: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v) u.set(k, v);
    const s = u.toString();
    return s ? `?${s}` : "?";
  };
  const q = url({ frd: frd?.id, gap: gapSel?.id, q: sp.q, stage: sp.stage });
  const here = `/programs/${program.code}/requirements${q === "?" ? "" : q}`; // return address for pane forms
  const signedOff = allGaps.filter((g) => isSignedOff(g.stage)).length;
  const withoutFrd = modules.filter((m) => !frds.some((f) => f.moduleId === m.id));
  const paneOpen = !!(frd || gapSel);

  return (
    <>
      <ProgramTabs program={program} may={may} on="requirements" />
      <div className="bar-head">
        <h1>Requirements</h1>
        {may.req.edit && modules.length > 0 && (
          <details className="importbox" open={!!sp.mod || undefined}>
            <summary className="btn">+ New FRD</summary>
            <div className="req-pop"><NewFrdForm programId={program.id} modules={modules} moduleId={sp.mod} docs={freeDocs} /></div>
          </details>
        )}
        {may.req.edit && frds.length > 0 && (
          <details className="importbox">
            <summary className="btn primary">+ New Gap</summary>
            <div className="req-pop wide"><NewGapForm frds={frds} frdId={frd?.id} milestones={milestones} ret={here} /></div>
          </details>
        )}
        {may.req.edit && <ImportBox action={importGaps} programId={program.id} kind="gaps" label="the customer's Gap register (one row per Gap ID; FRDs are created per module when missing)" button="Import Gaps" />}
      </div>
      <Flash e={sp.e} ok={sp.ok} />

      {allGaps.length === 0 && (
        <section className="widget req-start">
          <header>How Requirements work</header>
          {!modules.length ? (
            <p>This program has no modules yet. Add them in <Link href={`/programs/${program.code}/setup`}>Program Setup</Link> first: each module gets its own FRD.</p>
          ) : (
            <ol className="req-steps">
              <li className={frds.length ? "done" : "now"}>
                <b>FRD for a module</b>
                <span className="muted small">Use + New FRD. If the signed FRD is already in Documents, pick it there, or upload it after.</span>
              </li>
              <li className={frds.length ? "now" : ""}>
                <b>Gap IDs from the FRD</b>
                <span className="muted small">Open the FRD: its PDF shows on the right with a Gap form next to it. Use Full screen to read and type side by side. Or Import Gaps from the register.</span>
              </li>
              <li>
                <b>Solution IDs and tasks per Gap</b>
                <span className="muted small">Open a Gap: add its Solution IDs (Report, Interface, Configuration …), then split each into tasks for the plan or link existing tasks.</span>
              </li>
            </ol>
          )}
        </section>
      )}

      {allGaps.length > 0 && (
        <div className="tiles">
          <div className="tile"><label>FRDs</label><b>{frds.length}</b><span>{frds.filter((f) => f.status === "SIGNED").length} customer signed</span></div>
          <div className="tile"><label>Gaps</label><b>{allGaps.length}</b><span>{allGaps.filter((g) => g.stage === "NOT_STARTED").length} not started</span></div>
          <div className="tile"><label>In UAT</label><b>{allGaps.filter((g) => g.stage === "IN_UAT").length}</b><span>waiting for sign-off</span></div>
          <div className="tile"><label>Signed Off</label><b>{signedOff}</b><span>{pct(signedOff / allGaps.length)} of Gaps</span></div>
        </div>
      )}

      <div className={`req-lib${paneOpen ? " with-pane" : ""}`}>
        <nav className="widget req-tree" aria-label="FRDs">
          <Link href={url({ q: sp.q, stage: sp.stage })} className={!frd ? "on" : ""}><span className="req-tree-t"><b>All Gaps</b></span><span className="n">{allGaps.length}</span></Link>
          <h6>FRDs by Module</h6>
          {frds.map((f) => (
            <Link key={f.id} href={url({ frd: f.id })} className={frd?.id === f.id ? "on" : ""} title={`${f.ref} · ${f.title}`}>
              <span className="req-tree-t"><b>{f.module.code}</b> <small>{f.module.name}</small></span>
              <span className="n">{f.gaps.length}</span>
              <small className="req-tree-s"><span className={frdLoz(f.status)}>{FRD_STATUS[f.status]}</span>{f.document ? " · PDF" : " · no file"}</small>
            </Link>
          ))}
          {!frds.length && <p className="muted small">No FRD yet.</p>}
          {withoutFrd.length > 0 && (
            <>
              <h6>Modules without an FRD</h6>
              {withoutFrd.map((m) => (
                <div key={m.id} className="req-tree-row">
                  <span title={m.name}>{m.code} · {m.name}</span>
                  {may.req.edit && <Link className="btn sm" href={`?mod=${m.id}`}>+ FRD</Link>}
                </div>
              ))}
            </>
          )}
        </nav>

        <section className="widget req-list">
          <div className="req-list-head">
            <b>{frd ? `${frd.ref} · ${frd.title}` : "All Gaps"}</b>
            <form className="req-search">
              {frd && <input type="hidden" name="frd" value={frd.id} />}
              {sp.stage && <input type="hidden" name="stage" value={sp.stage} />}
              <input name="q" defaultValue={sp.q} placeholder="Search Gap, Solution ID, requirement, owner" aria-label="Search Gaps" />
              {(sp.q || sp.stage) && <Link href={url({ frd: frd?.id })} className="small">Clear</Link>}
            </form>
          </div>
          <div className="chips req-stages" aria-label="Filter by stage">
            <Link href={url({ frd: frd?.id, q: sp.q })} className={`chip${!sp.stage ? " on" : ""}`}>All · {scopeGaps.length}</Link>
            {GAP_STAGES.map((s) => (
              <Link key={s.code} href={url({ frd: frd?.id, q: sp.q, stage: s.code })} className={`chip${sp.stage === s.code ? " on" : ""}${stageCount(s.code) ? "" : " zero"}`}>{s.label} · {stageCount(s.code)}</Link>
            ))}
          </div>
          {gaps.length > 0 ? (
            <table className="req-gaps">
              <thead><tr><th>Gap ID</th><th>Requirement</th>{!frd && <th>Module</th>}<th>Stage</th><th>Solution IDs</th><th>Tasks</th>{!paneOpen && <><th>Owner</th><th>Due</th></>}</tr></thead>
              <tbody>
                {gaps.map((g) => {
                  const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
                  const p = gapProgress(g.stage, leaf);
                  const href = url({ frd: frd?.id, gap: g.id, q: sp.q, stage: sp.stage });
                  return (
                    <tr key={g.id} className={`click${gapSel?.id === g.id ? " sel" : ""}`}>
                      <td className="nowrap"><Link href={href}><b>{g.gapCode}</b></Link></td>
                      <td><Link href={href} className="rowlink">{g.title.length > 90 ? g.title.slice(0, 90) + "…" : g.title}</Link></td>
                      {!frd && <td>{g.frd.module.code}</td>}
                      <td><span className={stageLoz(g.stage)}>{stageLabel(g.stage)}</span></td>
                      <td className="small">{g.solutions.length ? g.solutions.map((s) => s.code).join(", ") : <span className="muted">–</span>}</td>
                      <td className="nowrap" data-sort={p}>{g.tasks.length ? <><span className="req-bar"><i style={{ width: `${Math.round(p * 100)}%` }} /></span> {g.tasks.length}</> : <span className="muted">–</span>}</td>
                      {!paneOpen && <><td>{g.owner ?? "–"}</td><td className="nowrap">{formatDate(g.due) || "–"}</td></>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="req-empty">
              {sp.stage || sp.q ? <p className="muted">No Gaps match this filter. <Link href={url({ frd: frd?.id })}>Clear the filter</Link>.</p>
                : frd ? <p className="muted">{frd.ref} has no Gaps yet. Add them with the form in the pane on the right, or Import Gaps.</p>
                  : frds.length ? <p className="muted">No Gaps yet. Open an FRD on the left to add Gaps from it, or Import Gaps.</p>
                    : <p className="muted">No FRD yet. Start with + New FRD.</p>}
            </div>
          )}
          <div className="req-list-foot muted small">{gaps.length} of {scopeGaps.length} Gaps{paneOpen ? "" : " · click an FRD or a Gap to open it on the right"}</div>
        </section>

        {gapSel ? (
          <PopOut className="widget req-pane" label={`Gap ${gapSel.gapCode}`}>
            <GapPane g={gapSel} programId={program.id} code={program.code} may={may} here={here} docs={docs} close={url({ frd: frd?.id, q: sp.q, stage: sp.stage })} />
          </PopOut>
        ) : frd ? (
          <PopOut className="widget req-pane req-frdpane" label={`FRD ${frd.ref}`}>
            <div className="req-pane-head">
              <div>
                <h2>{frd.ref} <span className={frdLoz(frd.status)}>{FRD_STATUS[frd.status]}</span></h2>
                <div>{frd.title}</div>
                <div className="muted small">
                  {frd.module.name}{frd.version ? ` · Version ${frd.version}` : ""}
                  {frd.signedOn ? ` · Signed ${formatDate(frd.signedOn)}${frd.signedBy ? ` by ${frd.signedBy}` : ""}` : ""}
                </div>
              </div>
              <Link href={url({ q: sp.q, stage: sp.stage })} className="btn sm" title="Close the pane">✕</Link>
            </div>
            <div className="form-row req-pane-actions">
              {doc && <a className="btn sm" href={`/api/documents/${doc.id}${doc.mime === "application/pdf" ? "?inline=1" : ""}`} target="_blank" rel="noreferrer">{doc.mime === "application/pdf" ? "Open PDF in a tab" : `Download ${doc.fileName}`}</a>}
              {frd.document && <Link className="btn sm" href={`/programs/${program.code}/documents?doc=${frd.document.id}`}>{frd.document.ref} in Documents</Link>}
              {may.req.edit && (
                <details className="importbox" open={(!frd.document && !frd.gaps.length) || undefined}>
                  <summary className={`btn sm${frd.document ? "" : " primary"}`}>{frd.document ? "Change file" : "Add FRD file"}</summary>
                  <div className="req-pop">
                    {freeDocs.length > 0 && (
                      <form action={linkFrdDocument} className="stack">
                        <input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="ret" value={here} />
                        <b className="small">Use a document already in Documents</b>
                        <select name="documentId" required defaultValue="">{[<option key="" value="" disabled>Pick a document</option>, ...freeDocs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)]}</select>
                        <div><button className="btn primary sm">Link Document</button></div>
                      </form>
                    )}
                    <form action={uploadFrdFile} className="stack" style={{ marginTop: freeDocs.length ? 14 : 0 }}>
                      <input type="hidden" name="frdId" value={frd.id} />
                      <b className="small">{doc ? `${freeDocs.length ? "Or upload" : "Upload"} version ${frd.document!.currentVersion + 1}` : `${freeDocs.length ? "Or upload" : "Upload"} the signed PDF`}</b>
                      <input type="file" name="file" accept={ACCEPT} required />
                      <input name="note" placeholder="What changed (optional)" maxLength={300} />
                      <div><button className="btn sm">Upload</button></div>
                    </form>
                    {frd.document && (
                      <form action={linkFrdDocument} style={{ marginTop: 12 }}>
                        <input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="ret" value={here} /><input type="hidden" name="documentId" value="" />
                        <button className="btn link small">Unlink {frd.document.ref} (it stays in Documents)</button>
                      </form>
                    )}
                  </div>
                </details>
              )}
              {(may.req.edit || may.req.approve) && (
                <details className="importbox">
                  <summary className="btn sm">Edit FRD</summary>
                  <form action={updateFrd} className="req-form two req-pop-form">
                    <input type="hidden" name="id" value={frd.id} />
                    <label className="fld wide">Title<input name="title" defaultValue={frd.title} required maxLength={200} readOnly={!may.req.edit} /></label>
                    <label className="fld">Version<input name="version" defaultValue={frd.version ?? ""} maxLength={20} readOnly={!may.req.edit} /></label>
                    <label className="fld">Status<select name="status" defaultValue={frd.status}>
                      {Object.entries(FRD_STATUS).filter(([k]) => may.req.approve || k !== "SIGNED" || frd.status === "SIGNED").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select></label>
                    <label className="fld">Signed By<input name="signedBy" defaultValue={frd.signedBy ?? ""} maxLength={120} /></label>
                    <span className="fld"><DateInput name="signedOn" label="Signed On " defaultValue={frd.signedOn} /></span>
                    <div className="wide"><button className="btn primary">Save FRD</button></div>
                  </form>
                </details>
              )}
            </div>
            <div className="req-frd-body">
              <div className="req-doc">
                {doc?.mime === "application/pdf" ? <iframe className="req-pdf" src={`/api/documents/${doc.id}?inline=1`} title={`${frd.ref} PDF`} />
                  : doc ? <p className="muted">This file type has no preview. <a href={`/api/documents/${doc.id}`}>Download {doc.fileName}</a>.</p>
                    : <div className="req-nodoc"><b>No FRD file yet</b><span className="muted small">Use Add FRD file to link the signed FRD from Documents or upload it.</span></div>}
              </div>
              {may.req.edit && (
                <div className="req-quickgap">
                  <h3>Add a Gap from this FRD</h3>
                  <p className="muted small">Read the FRD, then type each Gap here. Full screen puts the PDF and this form side by side.</p>
                  <NewGapForm frds={frds} frdId={frd.id} milestones={milestones} ret={here} compact />
                  {gaps.length > 0 && <>
                    <h3 style={{ marginTop: 14 }}>Gaps in {frd.ref} ({frd.gaps.length})</h3>
                    <ul className="req-mini">
                      {gaps.slice(0, 200).map((g) => <li key={g.id}><Link href={url({ frd: frd.id, gap: g.id })}><b>{g.gapCode}</b></Link> <span>{g.title.slice(0, 70)}</span></li>)}
                    </ul>
                  </>}
                </div>
              )}
            </div>
          </PopOut>
        ) : null}
      </div>
    </>
  );
}

function GapPane({ g, programId, code, may, here, docs, close }: {
  g: GapSel; programId: string; code: string; may: { req: { edit: boolean; approve: boolean } }; here: string; docs: Doc[]; close: string;
}) {
  const i = stageIndex(g.stage);
  const prev = GAP_STAGE_CODES[i - 1], next = GAP_STAGE_CODES[i + 1];
  const rights = { edit: may.req.edit, approve: may.req.approve };
  const canPrev = prev && !stageMoveAllowed(g.stage, prev, rights);
  const canNext = next && !stageMoveAllowed(g.stage, next, rights);
  const groups = [...g.solutions.map((s) => ({ s, tasks: g.tasks.filter((t) => t.solutionId === s.id) })), { s: null, tasks: g.tasks.filter((t) => !t.solutionId) }];
  const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
  const hidden = <><input type="hidden" name="gapId" value={g.id} /><input type="hidden" name="ret" value={here} /></>;
  const solSelect = (def?: string | null) => (
    <select name="solutionId" defaultValue={def ?? ""} aria-label="Solution ID"><option value="">Gap only (no Solution ID)</option>{g.solutions.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.title.slice(0, 40)}</option>)}</select>
  );

  return (
    <>
      <div className="req-pane-head">
        <div>
          <h2>{g.gapCode} <span className={stageLoz(g.stage)}>{stageLabel(g.stage)}</span>{g.priority && <span className="loz risk">{g.priority}</span>}</h2>
          <div>{g.title}</div>
          <div className="muted small">Owner {g.owner ?? "not set"} · {g.milestone ? `${g.milestone.code} ${g.milestone.name}` : "No milestone"}{g.due ? ` · Due ${formatDate(g.due)}` : ""} · {pct(gapProgress(g.stage, leaf))} done</div>
        </div>
        <Link href={close} className="btn sm" title="Close the pane">✕</Link>
      </div>

      <div className="req-chain" aria-label="Mapping">
        <Link href={`?frd=${g.frdId}`}><small>FRD</small>{g.frd.ref}</Link><i>→</i>
        <span className="on"><small>Gap ID</small>{g.gapCode}</span><i>→</i>
        <span><small>Solution IDs</small>{g.solutions.length}</span><i>→</i>
        <span><small>Tasks</small>{g.tasks.length}</span>
      </div>

      <section className="req-sec">
        <h3>Stage</h3>
        <div className="stepper">{GAP_STAGES.map((s, k) => <span key={s.code} className={k < i ? "d" : k === i ? "c" : ""} title={s.label}>{s.label}</span>)}</div>
        {(canPrev || canNext) && (
          <form action={moveGapStage} className="form-row">
            <input type="hidden" name="id" value={g.id} /><input type="hidden" name="ret" value={here} />
            <input name="comment" placeholder={next === "SIGNED_OFF" ? "Sign-off comment" : "Comment (optional)"} maxLength={500} style={{ flex: 1, minWidth: 160 }} />
            {canPrev && <button className="btn sm" name="to" value={prev}>Back</button>}
            {canNext && <button className="btn sm primary" name="to" value={next}>{next === "SIGNED_OFF" ? "Sign Off" : `Move to ${stageLabel(next)}`}</button>}
          </form>
        )}
      </section>

      <section className="req-sec">
        <h3>Solution IDs and Tasks</h3>
        {!g.solutions.length && !g.tasks.length && <p className="muted small">Nothing yet. Add the Solution IDs that deliver this Gap, then split each into tasks.</p>}
        {groups.filter((x) => x.s || x.tasks.length).map(({ s, tasks }) => (
          <div key={s?.id ?? "none"} className={`req-sol${s ? "" : " none"}`}>
            <div className="req-sol-head">
              {s ? <><b>{s.code}</b>{s.type && <span className="loz">{s.type}</span>}<span className="req-sol-t">{s.title}</span></> : <b className="muted">Tasks under the Gap only</b>}
              {s && may.req.edit && (
                <form action={deleteSolution}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="ret" value={here} /><button className="btn sm" title={`Remove ${s.code}; its tasks stay on the Gap`}>✕</button></form>
              )}
            </div>
            {s && (
              <div className="small req-sol-doc">
                {s.document ? <>Solution document: <Link href={`/programs/${code}/documents?doc=${s.document.id}`}>{s.document.ref ?? s.document.title}</Link></> : <span className="muted">No solution document</span>}
                {may.req.edit && docs.length > 0 && (
                  <form action={setSolutionDocument} className="form-row tight">
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="ret" value={here} />
                    <select name="documentId" defaultValue={s.document?.id ?? ""} aria-label="Solution document" data-nocbx><option value="">No document</option>{docs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)}</select>
                    <button className="btn sm">Set</button>
                  </form>
                )}
              </div>
            )}
            {tasks.length > 0 && (
              <table className="req-tasks" data-nosort data-noexport>
                <tbody>
                  {tasks.map(({ task: t, solutionId }) => (
                    <tr key={t.id}>
                      <td className="nowrap"><Link href={`/tasks/${t.id}`}>{t.ref}</Link></td>
                      <td>{t.title}</td><td className="muted small">{t.ownerName ?? ""}</td><td className="nowrap">{pct(t.pctComplete)}</td>
                      {may.req.edit && (
                        <td className="nowrap req-task-act">
                          {g.solutions.length > 0 && (
                            <details className="importbox">
                              <summary className="btn sm" title="Move under another Solution ID">⇄</summary>
                              <form action={setTaskSolution} className="stack">{hidden}<input type="hidden" name="taskId" value={t.id} />{solSelect(solutionId)}<div><button className="btn sm primary">Move</button></div></form>
                            </details>
                          )}
                          <form action={unlinkGapTask}>{hidden}<input type="hidden" name="taskId" value={t.id} /><button className="btn sm" title="Unlink from this Gap (the task stays in the plan)">✕</button></form>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}

        {may.req.edit && (
          <div className="req-adds">
            <details className="req-add" open={!g.solutions.length || undefined}>
              <summary>+ Add Solution ID</summary>
              <form action={addSolution} className="req-form two">
                {hidden}
                <label className="fld">Solution ID<input name="code" required maxLength={40} placeholder="e.g. RICEFW-R-012" /></label>
                <label className="fld">Type<select name="type" defaultValue="" data-nocbx><option value="">–</option>{SOLUTION_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
                <label className="fld wide">What it is<input name="title" required maxLength={300} placeholder="e.g. Z-report: project cost and progress" /></label>
                {docs.length > 0 && <label className="fld wide">Solution document (optional)<select name="documentId" defaultValue=""><option value="">None yet</option>{docs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)}</select></label>}
                <div className="wide"><button className="btn primary sm">Add Solution ID</button></div>
              </form>
            </details>
            <details className="req-add" open={(g.solutions.length > 0 && !g.tasks.length) || undefined}>
              <summary>+ Split into new tasks</summary>
              <form action={splitGapTasks} className="req-form two">
                {hidden}
                <label className="fld wide">Tasks, one per line<textarea name="lines" rows={4} required maxLength={8000} placeholder={"FS for the report\nABAP development\nUnit test\nUAT support"} /></label>
                <label className="fld">Under Solution ID{solSelect()}</label>
                <label className="fld">Owner (optional)<input name="owner" maxLength={120} /></label>
                <span className="fld"><DateInput name="due" label="Due (optional) " /></span>
                <div className="wide"><button className="btn primary sm">Create Tasks</button> <span className="muted small">They go into the {g.frd.module.code} plan, linked to {g.gapCode}.</span></div>
              </form>
            </details>
            <details className="req-add">
              <summary>+ Link an existing task</summary>
              <form action={linkGapTask} className="req-form">
                {hidden}
                <TaskPicker programId={programId} />
                <label className="fld">Under Solution ID{solSelect()}</label>
                <div><button className="btn sm">Link Task</button></div>
              </form>
            </details>
          </div>
        )}
      </section>

      <p className="small" style={{ marginTop: 12 }}><Link href={`/programs/${code}/requirements/${encodeURIComponent(g.id)}`}>Open the full Gap page</Link> for documents, dependencies, edits and history.</p>
    </>
  );
}
