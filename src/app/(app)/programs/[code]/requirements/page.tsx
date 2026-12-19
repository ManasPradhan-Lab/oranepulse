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
  addSolution, deleteFrd, createFrd, createGap, deleteSolution, frdAttachment, importGaps, linkFrdDocument, linkGapTask, moveGapStage, setSolutionDocument,
  setTaskSolution, splitGapTasks, unlinkGapTask, updateFrd, uploadFrdFile,
} from "@/server/delivery/requirements";
import { Flash, ImportBox, ProgramTabs } from "@/components/delivery/ui";
import { PopOut } from "@/components/delivery/PopOut";
import { GapGrid, type GapInfo } from "@/components/delivery/GapGrid";
import { ModulePicker, type PickOpt } from "@/components/delivery/ModulePicker";
import { EscClosesPopovers, PopClose } from "@/components/delivery/PopClose";
import { LiveSearch } from "@/components/delivery/LiveSearch";
import { ListColumns } from "@/components/delivery/ListColumns";
import { TaskPicker } from "@/components/delivery/TaskPicker";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";

/** Requirements list columns (Manas 19 Dec: a Columns picker shows or hides any Gap field). on = shown by default. */
const LIST_COLS: { key: string; label: string; on: boolean; cls?: string }[] = [
  { key: "gapCode", label: "Gap ID", on: true, cls: "nowrap" },
  { key: "sourceDoc", label: "Source Document", on: false, cls: "small" },
  { key: "area", label: "Area", on: false, cls: "small" },
  { key: "title", label: "Requirement", on: true },
  { key: "asIs", label: "AS-IS", on: false, cls: "small req-long" },
  { key: "toBe", label: "TO-BE", on: false, cls: "small req-long" },
  { key: "resolution", label: "Resolution", on: false, cls: "small req-long" },
  { key: "module", label: "Module", on: true },
  { key: "frd", label: "FRD", on: false, cls: "nowrap small" },
  { key: "priority", label: "Priority", on: false },
  { key: "status", label: "Status", on: false, cls: "small" },
  { key: "gapType", label: "Gap Type", on: false, cls: "small" },
  { key: "stage", label: "Stage", on: true },
  { key: "sol", label: "Solution IDs", on: true, cls: "small" },
  { key: "tasks", label: "Tasks", on: true, cls: "nowrap" },
  { key: "owner", label: "Owner", on: true },
  { key: "milestone", label: "Milestone", on: false, cls: "nowrap" },
  { key: "due", label: "Due", on: true, cls: "nowrap" },
  { key: "detail", label: "Detail", on: false, cls: "small req-long" },
];
type SP = { view?: string; pane?: string; frd?: string; gap?: string; stage?: string; q?: string; e?: string; ok?: string; mod?: string; m?: string };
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

type FrdRow = {
  id: string; title: string; version: string | null; status: string; docDate: string | null; docOn: Date | null; preparedBy: string | null; reviewedBy: string | null;
  moduleId: string; project: string | null; sourceSessions: string | null; scope: string | null; signedOn: Date | null; signedBy: string | null; module: Mod;
};

/** FRD cover fields (Manas 19 Dec): only the title is required. New FRDs can attach several files at once. */
function FrdForm({ programId, programName, modules, moduleId, docs, frd, approve, edit = true, here }: {
  programId?: string; programName: string; modules: Mod[]; moduleId?: string; docs: Doc[]; frd?: FrdRow; approve: boolean; edit?: boolean; here?: string;
}) {
  const ro = !edit;
  return (
    <form action={frd ? updateFrd : createFrd} className="req-form two">
      {programId && <input type="hidden" name="programId" value={programId} />}
      {frd && <input type="hidden" name="id" value={frd.id} />}
      {here && <input type="hidden" name="ret" value={here} />}
      <label className="fld wide">Document Title *<input name="title" required maxLength={200} defaultValue={frd?.title} readOnly={ro} placeholder="e.g. FRD — SAP PS: PS-FI Integration – Asset Settlement" /></label>
      {(() => { const genId = modules.find((m) => m.code === "GEN")?.id; const cur = frd?.moduleId ?? moduleId ?? ""; return (
        <label className="fld wide req-mod">Module <span className="muted small">(type to search)</span><select name="moduleId" defaultValue={cur === genId ? "" : cur} disabled={ro}>
          <option value="">Global / General (program level)</option>{modules.filter((m) => m.id !== genId).map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
        </select></label>); })()}
      <label className="fld">Version<input name="version" maxLength={20} defaultValue={frd?.version ?? ""} readOnly={ro} placeholder="1.0" /></label>
      <label className="fld">Status<select name="status" defaultValue={frd?.status ?? "DRAFT"} data-nocbx>
        {Object.entries(FRD_STATUS).filter(([k]) => approve || k !== "SIGNED" || frd?.status === "SIGNED").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select></label>
      {ro ? <label className="fld">Date<input value={frd?.docOn ? formatDate(frd.docOn) : frd?.docDate ?? ""} readOnly /></label>
        : <span className="fld"><DateInput name="docOn" label="Date " defaultValue={frd?.docOn} />{frd?.docDate && !frd.docOn && <span className="small" style={{ color: "#974f0c" }}>Was text: “{frd.docDate}”. Type the date (e.g. 0106 = 1 June).</span>}</span>}
      <label className="fld">Prepared By<input name="preparedBy" maxLength={120} defaultValue={frd?.preparedBy ?? ""} readOnly={ro} /></label>
      <label className="fld">Reviewed By<input name="reviewedBy" maxLength={120} defaultValue={frd?.reviewedBy ?? ""} readOnly={ro} /></label>
      <label className="fld wide">Project<input name="project" maxLength={200} defaultValue={frd?.project ?? ""} readOnly={ro} placeholder={programName} /></label>
      <label className="fld wide">Source Sessions<input name="sourceSessions" maxLength={1000} defaultValue={frd?.sourceSessions ?? ""} readOnly={ro} placeholder="e.g. PS Workshops" /></label>
      <label className="fld wide">Scope<textarea name="scope" rows={2} maxLength={2000} defaultValue={frd?.scope ?? ""} readOnly={ro} placeholder="e.g. Asset Settlement: WBS → AUC → Fixed Asset" /></label>
      <span className="fld"><DateInput name="signedOn" label="Signed Off Date " defaultValue={frd?.signedOn} /></span>
      <label className="fld">Signed Off By (customer)<input name="signedBy" maxLength={120} defaultValue={frd?.signedBy ?? ""} /></label>
      {!frd && <>
        <label className="fld wide">Attach Documents (one or more; also saved in Documents)<input type="file" name="file" multiple accept={ACCEPT} /></label>
        {docs.length > 0 && <label className="fld wide">Or use a document already in Documents<select name="documentId" defaultValue=""><option value="">–</option>{docs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)}</select></label>}
      </>}
      <div className="wide"><SubmitButton pending={frd ? "Saving…" : "Creating…"}>{frd ? "Save FRD" : "Create FRD"}</SubmitButton></div>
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
  const { program, may, user } = await programPage(code, "requirements");
  const modules = await db.module.findMany({ where: { stream: { programId: program.id } }, orderBy: { code: "asc" } });
  const frds = await db.frd.findMany({
    where: { module: { stream: { programId: program.id } } },
    include: { module: true, gaps: { select: { stage: true } }, document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } },
    orderBy: [{ module: { code: "asc" } }, { ref: "asc" }],
  });
  const gapSel = sp.gap ? await loadGap(sp.gap, program.id) : null; // the open Gap also opens its FRD
  // The picker is modules only (Manas 19 Dec): ?m=<module> shows that module's Gaps. A module with one FRD opens it;
  // with several, the FRDs are chips in the list head. ?mod=<module> opens + New FRD for it.
  const validMod = (id?: string) => (id && modules.some((m) => m.id === id) ? id : undefined);
  const picked = frds.find((f) => f.id === (gapSel?.frdId ?? sp.frd));
  const modId = picked?.moduleId ?? validMod(sp.m) ?? validMod(sp.mod);
  const modFrds = modId ? frds.filter((f) => f.moduleId === modId) : [];
  const frd = picked ?? (modFrds.length === 1 ? modFrds[0] : null);
  const modSel = modId ? modules.find((m) => m.id === modId) ?? null : null;
  const allGaps = frds.flatMap((f) => f.gaps);
  const gaps = await db.gap.findMany({
    where: {
      frd: frd ? { id: frd.id } : modId ? { moduleId: modId } : { module: { stream: { programId: program.id } } },
      ...(sp.stage ? { stage: sp.stage } : {}),
    },
    include: { frd: { include: { module: true } }, milestone: { select: { code: true } }, solutions: { select: { code: true }, orderBy: { code: "asc" } }, tasks: { include: { task: { select: { pctComplete: true, kind: true } } } } },
    orderBy: { gapCode: "asc" },
  });
  const [milestones, docs] = await Promise.all([
    db.milestone.findMany({ where: { programId: program.id }, orderBy: [{ streamId: "asc" }, { code: "asc" }], include: { stream: true } }),
    may.req.edit ? db.document.findMany({ where: { programId: program.id, vault: "PROJECT" }, select: { id: true, ref: true, title: true, kind: true, linkedType: true, frd: { select: { id: true } } }, orderBy: [{ kind: "asc" }, { ref: "asc" }] }) : [],
  ]);
  const freeDocs = docs.filter((d) => !d.frd && !d.linkedType); // not yet the file of an FRD or another record
  const attachments = frd
    ? await db.document.findMany({
      where: { programId: program.id, OR: [{ linkedType: "FRD", linkedId: frd.id }, ...(frd.documentId ? [{ id: frd.documentId }] : [])] },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } }, orderBy: { createdAt: "asc" },
    })
    : [];
  const scopeGaps = frd ? frd.gaps : modId ? modFrds.flatMap((f) => f.gaps) : allGaps;
  const stageCount = (s: string) => scopeGaps.filter((g) => g.stage === s).length;
  const doc = frd?.document?.versions[0];
  const url = (o: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v) u.set(k, v);
    const s = u.toString();
    return s ? `?${s}` : "?";
  };
  const sc = { frd: frd?.id, m: frd ? undefined : modId }; // the open FRD, or the module when it has several
  const grid = sp.view === "grid" && frds.length > 0; // fast entry grid (Manas 19 Dec); read-only for people who can't edit Gaps
  const q = url({ ...sc, gap: gapSel?.id, view: grid ? "grid" : undefined, pane: grid && !gapSel && sp.pane === "frd" ? "frd" : undefined, stage: sp.stage });
  const here = `/programs/${program.code}/requirements${q === "?" ? "" : q}`; // return address for pane forms
  const signedOff = allGaps.filter((g) => isSignedOff(g.stage)).length;
  // The scope picker (Manas 19 Dec): Global / General first, then every module of the program, FRD or not
  const view = grid ? "grid" : undefined;
  const isGen = (m: { code: string }) => m.code === "GEN";
  const modsSorted = [...modules].sort((a, b) => Number(isGen(b)) - Number(isGen(a)) || a.code.localeCompare(b.code));
  const modName = (m: { code: string; name: string }) => isGen(m) ? "Global / General (program level)" : `${m.code} · ${m.name}`;
  const gapsOf = (n: number) => `${n} Gap${n === 1 ? "" : "s"}`;
  const pickOpts: PickOpt[] = [
    { value: url({ view }), label: `All Gaps · ${allGaps.length}` },
    ...(!modules.some(isGen) && may.req.edit ? [{ value: "?mod=gen", label: "Global / General (program level) · no FRD yet: create it" }] : []),
    ...modsSorted.map((m) => {
      const fs = frds.filter((f) => f.moduleId === m.id);
      const tail = !fs.length ? `no FRD yet${may.req.edit ? ": create it" : ""}`
        : `${gapsOf(fs.reduce((n, f) => n + f.gaps.length, 0))}${fs.length > 1 ? ` · ${fs.length} FRDs` : ` · FRD ${FRD_STATUS[fs[0].status]}`}`;
      return { value: url({ m: m.id, view }), label: `${modName(m)} · ${tail}` };
    }),
  ];
  const pickValue = modId ? url({ m: modId, view }) : sp.mod ? `?mod=${sp.mod}` : url({ view });
  // Manas 19 Dec: the Requirements screen is the grid only (no list). Gaps open in a pane that slides over it; the FRD's
  // details and PDF open from "FRD Details". People who can't edit Gaps see the same grid read-only.
  // List: the pane is a third column. Grid: it slides over the grid, for a Gap opened with ↗ or the FRD's details.
  const paneOpen = grid ? !!(gapSel || (frd && sp.pane === "frd")) : !!(gapSel || (frd && sp.pane !== "off"));
  const info: Record<string, GapInfo> = Object.fromEntries(gaps.map((g) => {
    const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
    return [g.id, { stage: stageLabel(g.stage), cls: stageLoz(g.stage), sol: g.solutions.map((x) => x.code).join(", "), tasks: g.tasks.length, pct: gapProgress(g.stage, leaf), href: url({ ...sc, gap: g.id, view: "grid", stage: sp.stage }) }];
  }));
  const owners = grid ? [...new Set([...(await db.gap.findMany({ where: { frd: { module: { stream: { programId: program.id } } }, owner: { not: null } }, select: { owner: true }, distinct: ["owner"] })).map((g) => g.owner!), ...(await db.user.findMany({ where: { active: true, memberships: { some: { programId: program.id } } }, select: { name: true } }).catch(() => [])).map((u) => u.name)])].sort() : [];
  const gridDocs = grid
    ? (await db.document.findMany({ where: { programId: program.id, vault: "PROJECT" }, select: { id: true, ref: true, title: true, versions: { orderBy: { version: "desc" }, take: 1, select: { fileName: true } } }, orderBy: { updatedAt: "desc" } }))
      .map((d) => ({ id: d.id, ref: d.ref, title: d.title, file: d.versions[0]?.fileName ?? null }))
    : [];
  const types = grid ? (await db.gap.findMany({ where: { frd: { module: { stream: { programId: program.id } } }, gapType: { not: null } }, select: { gapType: true }, distinct: ["gapType"] })).map((g) => g.gapType!) : [];

  return (
    <>
      <ProgramTabs
        program={program} may={may} on="requirements"
        hint="Each FRD lists Gap IDs. Each Gap gets Solution IDs, and each Solution is split into tasks in the plan."
        actions={<>
          {may.req.edit && (
            <details className="importbox" open={!!sp.mod || undefined}>
              <summary className="btn">+ New FRD</summary>
              <div className="req-pop wide"><PopClose /><FrdForm programId={program.id} programName={program.name} modules={modules} moduleId={sp.mod === "gen" ? undefined : sp.mod ?? modId} docs={freeDocs} approve={may.req.approve} /></div>
            </details>
          )}
          {may.req.edit && frds.length > 0 && (
            <details className="importbox">
              <summary className="btn primary">+ New Gap</summary>
              <div className="req-pop wide"><PopClose /><NewGapForm frds={frds} frdId={frd?.id} milestones={milestones} ret={here} /></div>
            </details>
          )}
          {may.req.edit && <ImportBox action={importGaps} programId={program.id} kind="gaps" label="the customer's Gap register (one row per Gap ID; FRDs are created per module when missing)" button="Import Gaps" />}
        </>}
      />
      <Flash e={sp.e} ok={sp.ok} />
      <EscClosesPopovers />

      {allGaps.length === 0 && (
        <section className="widget req-start">
          <header>How Requirements work</header>
          {(

            <ol className="req-steps">
              <li className={frds.length ? "done" : "now"}>
                <b>Create the FRD</b>
                <span className="muted small">Use + New FRD: only the title is needed. Attach one or more documents (they are saved in Documents too), or pick one already there.</span>
              </li>
              <li className={frds.length ? "now" : ""}>
                <b>Gap IDs from the FRD</b>
                <span className="muted small">Open the FRD: its PDF shows on the right with a Gap form next to it, or use Grid Entry to type or paste many Gaps. Or Import Gaps from the register.</span>
              </li>
              <li>
                <b>Solution IDs and tasks per Gap</b>
                <span className="muted small">Open a Gap: add its Solution IDs (Report, Interface, Configuration …), then split each into tasks for the plan or link existing tasks.</span>
              </li>
            </ol>
          )}
        </section>
      )}

      {/* One slim strip (Manas 19 Dec): module, stage, search, the counts and List | Grid */}
      {frds.length + modules.length > 0 && (
        <div className="widget req-strip">
          {frds.length > 0 && (
            <span className="seg">
              <Link href={url({ ...sc, stage: sp.stage })} className={grid ? "" : "on"}>List</Link>
              <Link href={url({ ...sc, view: "grid", stage: sp.stage })} className={grid ? "on" : ""}>Grid Entry</Link>
            </span>
          )}
          <ModulePicker value={pickValue} opts={pickOpts} />
          <ModulePicker label="Stage" className="stage" value={url({ ...sc, view, stage: sp.stage })} opts={[
            { value: url({ ...sc, view }), label: `All stages · ${scopeGaps.length}` },
            ...GAP_STAGES.map((st) => ({ value: url({ ...sc, view, stage: st.code }), label: `${st.label} · ${stageCount(st.code)}` })),
          ]} />
          {gaps.length > 0 && <LiveSearch target=".req-gaps" total={gaps.length} grid={grid} />}
          <span className="grow" />
          {allGaps.length > 0 && (
            <span className="req-kpis small" aria-label="Totals">
              <span title={`${frds.filter((f) => f.status === "SIGNED").length} customer signed`}>FRDs <b>{frds.length}</b></span>
              <span title={`${allGaps.filter((g) => g.stage === "NOT_STARTED").length} not started`}>Gaps <b>{allGaps.length}</b></span>
              <span title="Waiting for customer sign-off">In UAT <b>{allGaps.filter((g) => g.stage === "IN_UAT").length}</b></span>
              <span>Signed Off <b>{signedOff}</b> <span className="muted">({pct(signedOff / allGaps.length)})</span></span>
            </span>
          )}
        </div>
      )}

      <div className={`req-lib no-tree${paneOpen ? " with-pane" : ""}${grid ? " grid-mode" : ""}`}>

        <section className="widget req-list">
          {(frd || modSel) && <div className="req-list-head">
            {modFrds.length > 1 && (
              <span className="seg req-frd-chips" aria-label={`FRDs of ${modSel?.code}`}>
                <Link href={url({ m: modId, view, stage: sp.stage })} className={frd ? "" : "on"} scroll={false}>All {modFrds.length} FRDs</Link>
                {modFrds.map((f) => <Link key={f.id} href={url({ frd: f.id, view, stage: sp.stage })} className={frd?.id === f.id ? "on" : ""} scroll={false} title={`${f.title} · ${gapsOf(f.gaps.length)} · ${FRD_STATUS[f.status]}`}>{f.ref}</Link>)}
              </span>
            )}
            {!frd && modSel && <span className="req-frd-name"><b>{modName(modSel)}</b> <span className="muted small">{modFrds.length ? `${gapsOf(scopeGaps.length)} across ${modFrds.length} FRDs` : "no FRD yet"}</span></span>}
            {frd && <span className="req-frd-name" title={`${frd.ref} · ${frd.title}`}><b>{frd.ref}</b> {frd.title}</span>}
            {grid && frd && <Link className="btn sm" href={url({ frd: frd.id, view: "grid", pane: "frd" })} scroll={false} title="The FRD's cover fields, documents and PDF">FRD Details</Link>}
            {frd && may.req.edit && !may.customer && (
                <details className="importbox req-del-box">
                  <summary className="btn sm" title={`Delete ${frd.ref} and its Gaps`}>Delete FRD</summary>
                  <form action={deleteFrd} className="req-pop stack req-del"><PopClose />
                    <input type="hidden" name="id" value={frd.id} />
                    <b>Delete {frd.ref}?</b>
                    <span className="small">This deletes the FRD and its <b>{frd.gaps.length} Gap{frd.gaps.length === 1 ? "" : "s"}</b>, with their Solution IDs and stage history. It cannot be undone.</span>
                    <span className="small muted">Tasks stay in the plan (their FRD and Gap links are cleared). Attached files stay in Documents.</span>
                    <label className="small"><input type="checkbox" name="confirm" value="yes" required /> Yes, delete {frd.ref} and its Gaps</label>
                    <div><button className="btn danger sm">Delete FRD</button></div>
                  </form>
                </details>
            )}
          </div>}
          {grid ? (
            <GapGrid
              key={`${frd?.id ?? "all"}-${sp.stage ?? ""}-${gaps.length}`} programId={program.id} frdId={frd?.id} frdRef={frd?.ref ?? undefined}
              rows={gaps.map((g) => ({ id: g.id, frd: g.frd.ref ?? g.frd.title, gapCode: g.gapCode, title: g.title, owner: g.owner ?? "", gapType: g.gapType ?? "", priority: g.priority ?? "", milestone: g.milestone?.code ?? "", due: g.due ? formatDate(g.due) : "", detail: g.detail ?? "", sourceDoc: g.sourceDoc ?? "", area: g.area ?? "", asIs: g.asIs ?? "", toBe: g.toBe ?? "", resolution: g.resolution ?? "", status: g.sourceStatus ?? "" }))}
              docs={gridDocs} frds={frds.map((f) => f.ref ?? f.title)} milestones={[...new Set(milestones.map((m) => m.code))]} owners={owners} types={types}
              info={info} readOnly={!may.req.edit} prefsKey={`gaps:${user.id}`} openId={gapSel?.id}
            />
          ) : <>
          {gaps.length > 0 && <div className="form-row req-list-tools"><span className="grow" /><ListColumns table=".req-gaps" storeKey={`gaps-list:${user.id}`} cols={LIST_COLS.filter((c) => c.key !== "gapCode").map((c) => ({ key: c.key, label: c.label, on: c.key === "module" ? !frd : c.on }))} /></div>}
          {gaps.length > 0 ? (
            <table className="req-gaps">
              <thead><tr>{LIST_COLS.map((c) => <th key={c.key} data-col={c.key} className={c.key === "gapCode" ? undefined : "opt-col"}>{c.label}</th>)}</tr></thead>
              <tbody>
                {gaps.map((g) => {
                  const leaf = g.tasks.map((t) => t.task).filter((t) => t.kind === "TASK");
                  const p = gapProgress(g.stage, leaf);
                  const href = url({ ...sc, gap: g.id, stage: sp.stage });
                  const long = (v: string | null) => v ? <span title={v}>{v.length > 120 ? v.slice(0, 120) + "…" : v}</span> : <span className="muted">–</span>;
                  const cell: Record<string, React.ReactNode> = {
                    gapCode: <Link href={href}><b>{g.gapCode}</b></Link>,
                    sourceDoc: g.sourceDocId ? <Link href={`/programs/${program.code}/documents?doc=${g.sourceDocId}`} title="Open in Documents">{g.sourceDoc ?? "Document"}</Link> : long(g.sourceDoc),
                    area: long(g.area),
                    title: <Link href={href} className="rowlink" title={g.title}>{g.title.length > 90 ? g.title.slice(0, 90) + "…" : g.title}</Link>,
                    asIs: long(g.asIs), toBe: long(g.toBe), resolution: long(g.resolution),
                    module: g.frd.module.code, frd: g.frd.ref ?? g.frd.title,
                    priority: g.priority ?? <span className="muted">–</span>, status: g.sourceStatus ?? <span className="muted">–</span>, gapType: g.gapType ?? <span className="muted">–</span>,
                    stage: <span className={stageLoz(g.stage)}>{stageLabel(g.stage)}</span>,
                    sol: g.solutions.length ? g.solutions.map((s) => s.code).join(", ") : <span className="muted">–</span>,
                    tasks: g.tasks.length ? <><span className="req-bar"><i style={{ width: `${Math.round(p * 100)}%` }} /></span> {g.tasks.length}</> : <span className="muted">–</span>,
                    owner: g.owner ?? "–", milestone: g.milestone?.code ?? "–", due: formatDate(g.due) || "–", detail: long(g.detail),
                  };
                  return (
                    <tr key={g.id} className={`click${gapSel?.id === g.id ? " sel" : ""}`} data-s={[g.gapCode, g.title, g.area, g.asIs, g.toBe, g.resolution, g.detail, g.owner, g.gapType, g.priority, g.sourceDoc, g.sourceStatus, stageLabel(g.stage), g.frd.module.code, g.frd.module.name, g.frd.ref, g.milestone?.code, ...g.solutions.map((x) => x.code)].filter(Boolean).join(" ").toLowerCase()}>
                      {LIST_COLS.map((c) => <td key={c.key} data-col={c.key} className={c.cls} data-sort={c.key === "tasks" ? p : c.key === "due" ? g.due?.toISOString() ?? "" : undefined}>{cell[c.key]}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="req-empty">
              {sp.stage ? <p className="muted">No Gaps match this filter. <Link href={url({ ...sc })}>Clear the filter</Link>.</p>
                : frd ? <p className="muted">{frd.ref} has no Gaps yet. Use Grid Entry above, + New Gap, or Import Gaps to add them.</p>
                  : modSel && !modFrds.length ? <p className="muted">{modName(modSel)} has no FRD yet.{may.req.edit && <> <Link href={url({ m: modSel.id, mod: modSel.id })}>Create its FRD</Link>.</>}</p>
                  : frds.length ? <p className="muted">No Gaps yet. Pick a module above to add Gaps from its FRD, or Import Gaps.</p>
                    : <p className="muted">No FRD yet. Start with + New FRD.</p>}
            </div>
          )}
          <div className="req-list-foot muted small">{gaps.length} of {scopeGaps.length} Gaps{paneOpen ? "" : " · click a Gap to open it on the right"}</div>
          </>}
        </section>


        {!paneOpen ? null : gapSel ? (
          <PopOut className="widget req-pane" label={`Gap ${gapSel.gapCode}`}>
            <GapPane g={gapSel} programId={program.id} code={program.code} may={may} here={here} docs={docs} close={url({ ...sc, view: grid ? "grid" : undefined, stage: sp.stage })} />
          </PopOut>
        ) : frd ? (
          <PopOut className="widget req-pane req-frdpane" label={`FRD ${frd.ref}`}>
            <div className={`req-frd-wrap${doc?.mime === "application/pdf" ? " has-pdf" : ""}`}>
            <div className="req-frd-side">
            <div className="req-pane-head">
              <div>
                <h2>{frd.ref} <span className={frdLoz(frd.status)}>{FRD_STATUS[frd.status]}</span></h2>
                <div>{frd.title}</div>
              </div>
              <Link href={grid ? url({ frd: frd.id, view: "grid" }) : url({ frd: frd.id, pane: "off", stage: sp.stage })} className="btn sm" title="Close the pane" scroll={false}>✕</Link>
            </div>
            <div className="form-row req-pane-actions">
              {doc && <a className="btn sm" href={`/api/documents/${doc.id}${doc.mime === "application/pdf" ? "?inline=1" : ""}`} target="_blank" rel="noreferrer">{doc.mime === "application/pdf" ? "Open PDF in a tab" : `Download ${doc.fileName}`}</a>}
              {may.req.edit && (
                <details className="importbox" open={(!attachments.length && !frd.gaps.length) || undefined}>
                  <summary className={`btn sm${attachments.length ? "" : " primary"}`}>Attach Documents</summary>
                  <div className="req-pop"><PopClose />
                    <form action={uploadFrdFile} className="stack">
                      <input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="ret" value={here} />
                      <b className="small">Upload one or more files</b>
                      <span className="muted small">Each file is saved in Documents › Requirements › {frd.module.code} too.</span>
                      <input type="file" name="file" multiple accept={ACCEPT} required />
                      <div><button className="btn primary sm">Attach</button></div>
                    </form>
                    {freeDocs.length > 0 && (
                      <form action={linkFrdDocument} className="stack" style={{ marginTop: 14 }}>
                        <input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="ret" value={here} />
                        <b className="small">Or attach a document already in Documents</b>
                        <select name="documentId" required defaultValue="">{[<option key="" value="" disabled>Pick a document</option>, ...freeDocs.map((d) => <option key={d.id} value={d.id}>{docLabel(d)}</option>)]}</select>
                        <div><button className="btn sm">Attach Document</button></div>
                      </form>
                    )}
                  </div>
                </details>
              )}
              {(may.req.edit || may.req.approve) && (
                <details className="importbox">
                  <summary className="btn sm">Edit FRD</summary>
                  <div className="req-pop wide"><PopClose /><FrdForm programName={program.name} modules={modules} docs={[]} frd={frd} approve={may.req.approve} edit={may.req.edit} here={here} /></div>
                </details>
              )}
            </div>
            <dl className="req-cover">
              <dt>Version</dt><dd>{frd.version ?? "–"}</dd>
              <dt>Status</dt><dd>{FRD_STATUS[frd.status]}</dd>
              <dt>Date</dt><dd>{frd.docOn ? formatDate(frd.docOn) : frd.docDate ? <span title="Old free text: edit the FRD to set a date">{frd.docDate}</span> : "–"}</dd>
              <dt>Prepared By</dt><dd>{frd.preparedBy ?? "–"}</dd>
              <dt>Reviewed By</dt><dd className="span3">{frd.reviewedBy ?? "–"}</dd>
              <dt>Module</dt><dd className="span3">{frd.module.code} · {frd.module.name}</dd>
              <dt>Project</dt><dd className="span3">{frd.project ?? program.name}</dd>
              <dt>Source Sessions</dt><dd className="span3">{frd.sourceSessions ?? "–"}</dd>
              <dt>Scope</dt><dd className="pre span3">{frd.scope ?? "–"}</dd>
              <dt>Signed Off</dt><dd className="span3">{frd.signedOn ? formatDate(frd.signedOn) : "–"}{frd.signedBy ? ` by ${frd.signedBy} (customer)` : ""}</dd>
            </dl>
            <div className="req-attach">
              <h3>Documents ({attachments.length})</h3>
              {!attachments.length && <p className="muted small">No document attached yet.</p>}
              {attachments.map((d) => {
                const v = d.versions[0];
                const isMain = d.id === frd.documentId;
                return (
                  <div key={d.id} className={`req-att${isMain ? " main" : ""}`}>
                    <a href={v ? `/api/documents/${v.id}${v.mime === "application/pdf" ? "?inline=1" : ""}` : "#"} target="_blank" rel="noreferrer" title={v?.fileName}>{d.ref ?? "DOC"}</a>
                    <span className="req-att-t" title={d.title}>{d.title}{v ? <small className="muted"> · v{d.currentVersion} · {v.fileName}</small> : null}</span>
                    {isMain ? <span className="loz prog" title="Shown in the preview">Main</span> : may.req.edit && (
                      <form action={frdAttachment}><input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="documentId" value={d.id} /><input type="hidden" name="ret" value={here} /><button className="btn sm" name="op" value="main" title="Show this one in the preview">Make Main</button></form>
                    )}
                    <Link className="btn sm" href={`/programs/${program.code}/documents?doc=${d.id}`} title="Open in Documents">↗</Link>
                    {may.req.edit && (
                      <form action={frdAttachment}><input type="hidden" name="frdId" value={frd.id} /><input type="hidden" name="documentId" value={d.id} /><input type="hidden" name="ret" value={here} /><button className="btn sm" name="op" value="detach" title="Detach from this FRD (it stays in Documents)">✕</button></form>
                    )}
                  </div>
                );
              })}
            </div>
              {may.req.edit && (
                <div className="req-quickgap">
                  {!grid && <p><Link className="btn primary" href={url({ frd: frd.id, view: "grid" })}>Enter Gaps in a Grid</Link> <span className="muted small">fast entry, one row per Gap, paste from Excel</span></p>}
                  <h3>Or add one Gap here</h3>
                  <p className="muted small">Read the FRD, then type each Gap here. Full screen shows the PDF beside this form.</p>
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
              <div className="req-doc">
                {doc?.mime === "application/pdf" ? <iframe className="req-pdf" src={`/api/documents/${doc.id}?inline=1`} title={`${frd.ref} PDF`} />
                  : doc ? <p className="muted">This file type has no preview. <a href={`/api/documents/${doc.id}`}>Download {doc.fileName}</a>.</p>
                    : <div className="req-nodoc"><b>No FRD file yet</b><span className="muted small">Use Attach Documents to upload the FRD or pick it from Documents.</span></div>}
              </div>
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

      {(g.sourceDoc || g.sourceDocId || g.area || g.asIs || g.toBe || g.resolution || g.sourceStatus || g.gapType) && (
        <dl className="req-cover">
          {(g.sourceDoc || g.sourceDocId) && <><dt>Source Document</dt><dd className="span3">{g.sourceDocId ? <Link href={`/programs/${code}/documents?doc=${g.sourceDocId}`}>{g.sourceDoc ?? "Open document"}</Link> : g.sourceDoc}</dd></>}
          {(g.area || g.sourceStatus) && <><dt>Area</dt><dd>{g.area ?? "–"}</dd><dt>Status</dt><dd>{g.sourceStatus ?? "–"}</dd></>}
          {g.gapType && <><dt>Gap Type</dt><dd className="span3">{g.gapType}</dd></>}
          {g.asIs && <><dt>AS-IS</dt><dd className="pre span3">{g.asIs}</dd></>}
          {g.toBe && <><dt>TO-BE</dt><dd className="pre span3">{g.toBe}</dd></>}
          {g.resolution && <><dt>Resolution</dt><dd className="pre span3">{g.resolution}</dd></>}
        </dl>
      )}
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
