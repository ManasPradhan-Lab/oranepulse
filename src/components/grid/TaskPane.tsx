"use client";
// Task details pane (Manas, 19 Dec): Shift+Enter or right-click › Open Task Details slides the task in from the right,
// like Asana, without leaving the Plan Grid. Blockers first ("why it's waiting"), then the fields, description,
// subtasks, tags and the rest. Grid fields are edited through the grid itself, so the row updates and auto-saves.
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { getTaskPane, saveTaskDetail, type TaskPaneData } from "@/server/tasks/pane";
import { attachTaskFile } from "@/server/tasks/attach";
import { RelationsPanel } from "@/components/tasks/Relations";
import { TagEditor } from "@/components/tags/TagEditor";
import { cellText, gapCodes, MAX_DEPTH, STATUS_LABEL, type ColKey, type GridRow } from "@/lib/grid";
import "@/styles/tags.css";

type Pick = { value: string; label: string };
type Props = {
  id: string;
  /** The task's row in the grid (live, with unsaved edits); absent when the task is not in this grid. */
  row?: GridRow;
  canEdit: (k: ColKey) => boolean;
  picks: (k: ColKey) => Pick[] | null;
  /** Applies typed text to a grid cell of this task; returns an error message, or null. */
  onEdit: (k: ColKey, text: string) => string | null;
  customFields: { slot: number; label: string; type: string }[];
  /** Applies typed text to a cell of another row (a subtask's tick box). */
  onEditRow: (id: string, k: ColKey, text: string) => string | null;
  /** Subtasks from the grid (live, with ones not saved yet), can they be added, and is a row saved. */
  subtasks: GridRow[]; canSubtask: boolean; saved: (id: string) => boolean;
  onAddSubtask: (title: string) => string | null;
  /** Bumps after each grid save, so the pane reloads what the server now has. */
  stamp: number;
  onOpen: (id: string) => void;
  onClose: () => void;
};

export function TaskPane(p: Props) {
  const [data, setData] = useState<{ id: string; at: string; d: TaskPaneData | null } | null>(null);
  const [reload, setReload] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const key = `${p.id}:${reload}:${p.stamp}`;
  useEffect(() => {
    let live = true;
    getTaskPane(p.id).then((d) => { if (live) setData({ id: p.id, at: key, d }); }).catch(() => { if (live) setData({ id: p.id, at: key, d: null }); });
    return () => { live = false; };
  }, [p.id, key]);
  // Esc closes the pane wherever focus is (the grid handles it too), except while typing a description
  const { onClose } = p;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !(e.target instanceof HTMLTextAreaElement) && !document.querySelector(".rel-dlg, .rel-pick")) onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  const d = data?.id === p.id ? data.d : undefined;
  const r = p.row;
  const loading = data?.id !== p.id;

  const edit = (k: ColKey, text: string) => { const e = p.onEdit(k, text); setErr(e); return !e; };
  const done = r?.status === "COMPLETE";

  return (
    <aside className="tp" role="dialog" aria-label={`Task details ${r?.ref ?? d?.ref ?? ""}`}>
      <header className="tp-bar">
        {r && r.kind === "TASK" && p.canEdit("status") && (
          <button className={`btn sm ${done ? "tp-done" : ""}`} onClick={() => edit("status", done ? "In Progress" : "Complete")}
            title={done ? "Mark as not complete" : "Mark this task complete"}>{done ? "✓ Completed" : "✓ Mark Complete"}</button>)}
        <span className="grow" />
        <span className="ref">{r?.ref ?? d?.ref ?? ""}</span>
        <Link className="btn sm" href={`/tasks/${encodeURIComponent(p.id)}`} title="Open the full task page">↗ Full Page</Link>
        <button className="btn sm" onClick={p.onClose} aria-label="Close task details" title="Close (Esc)">✕</button>
      </header>

      <div className="tp-body">
        {d?.parent && <p className="small muted tp-parent">in <a href="#" onClick={(e) => { e.preventDefault(); p.onOpen(d.parent!.id); }}>{d.parent.ref ?? ""} {d.parent.title}</a></p>}
        {r ? (
          <TextField key={`t:${p.id}:${r.title}`} className="tp-title" label="Task name" value={r.title} readOnly={!p.canEdit("title")} onCommit={(t) => edit("title", t)} />
        ) : <h2 className="tp-title">{d?.title ?? ""}</h2>}
        {r?.kind === "SECTION" && <p className="muted small">A section groups tasks. Its dates and % come from the tasks in it.</p>}
        {d && (d.customer.length + d.waitsOn.filter((x) => x.other.status !== "COMPLETE").length) > 0 && (
          <p className="tp-wait"><span className="loz risk">Waiting on {d.customer.length + d.waitsOn.filter((x) => x.other.status !== "COMPLETE").length}</span> <span className="small muted">see Why It&apos;s Waiting below</span></p>)}
        {err && <p className="err small" role="alert">{err}</p>}

        {r && r.kind === "TASK" && (
          <dl className="tp-fields">
            <Row label="Owner"><TextField key={`o:${p.id}:${r.owner}`} label="Owner" value={r.owner ?? ""} picks={p.picks("owner")} readOnly={!p.canEdit("owner")} onCommit={(t) => edit("owner", t)} placeholder="No owner" /></Row>
            <Row label="Status">
              <select value={STATUS_LABEL[r.status]} disabled={!p.canEdit("status")} aria-label="Status" onChange={(e) => edit("status", e.target.value)}>
                {Object.values(STATUS_LABEL).map((l) => <option key={l}>{l}</option>)}
              </select>
              <TextField key={`p:${p.id}:${r.pct}`} label="% complete" value={cellText(r, "pct")} readOnly={!p.canEdit("pct")} onCommit={(t) => edit("pct", t)} narrow /><span className="muted">%</span>
            </Row>
            <Row label="Planned">
              <TextField key={`ps:${p.id}:${r.plannedStart}`} label="Planned start" value={cellText(r, "plannedStart")} placeholder="DDMM" readOnly={!p.canEdit("plannedStart")} onCommit={(t) => edit("plannedStart", t)} narrow />
              <span className="muted">→</span>
              <TextField key={`pe:${p.id}:${r.plannedEnd}`} label="Planned end" value={cellText(r, "plannedEnd")} placeholder="DDMM" readOnly={!p.canEdit("plannedEnd")} onCommit={(t) => edit("plannedEnd", t)} narrow />
            </Row>
            <Row label="Actual">
              <TextField key={`as:${p.id}:${r.actualStart}`} label="Actual start" value={cellText(r, "actualStart")} placeholder="DDMM" readOnly={!p.canEdit("actualStart")} onCommit={(t) => edit("actualStart", t)} narrow />
              <span className="muted">→</span>
              <TextField key={`ae:${p.id}:${r.actualEnd}`} label="Actual end" value={cellText(r, "actualEnd")} placeholder="DDMM" readOnly={!p.canEdit("actualEnd")} onCommit={(t) => edit("actualEnd", t)} narrow />
            </Row>
            <Row label="Milestone"><TextField key={`m:${p.id}:${r.milestone}`} label="Milestone" value={r.milestone ?? ""} picks={p.picks("milestone")} readOnly={!p.canEdit("milestone")} onCommit={(t) => edit("milestone", t)} placeholder="None" /></Row>
            <Row label="FRD"><TextField key={`f:${p.id}:${r.frd}`} label="FRD" value={r.frd ?? ""} picks={p.picks("frd")} readOnly={!p.canEdit("frd")} onCommit={(t) => edit("frd", t)} placeholder="None" title={r.frdTitle ?? undefined} /></Row>
            <Row label="Gap IDs"><GapChips key={`g:${p.id}:${r.gaps}`} value={r.gaps ?? ""} picks={p.picks("gaps") ?? []} readOnly={!p.canEdit("gaps")} onSet={(t) => edit("gaps", t)} /></Row>
            {p.customFields.map((f) => { const k = `cf${f.slot}` as ColKey; return (
              <Row key={k} label={f.label}><TextField key={`${k}:${p.id}:${cellText(r, k)}`} label={f.label} value={cellText(r, k)} readOnly={!p.canEdit(k)} onCommit={(t) => edit(k, t)} placeholder={f.type === "date" ? "DDMM" : ""} /></Row>); })}
          </dl>)}

        {loading && !d && <p className="muted small">Loading…</p>}
        {data && data.id === p.id && !d && <p className="err small">This task could not be opened. It may have been deleted, or it is not saved yet.</p>}
        {d && (<>
          {d.kind !== "SECTION" && (r
            ? <Description key={`${d.id}:${r.detail ?? ""}`} text={r.detail ?? ""} canEdit={p.canEdit("detail")} onSave={async (t) => (edit("detail", t) ? null : "Not saved.")} />
            : <Description key={`${d.id}:${d.detail}`} text={d.detail} canEdit={d.editable} onSave={async (t) => { const x = await saveTaskDetail(d.id, t); return x.ok ? null : x.error; }} />)}
          {d.kind !== "SECTION" && <Files key={d.id} taskId={d.id} files={d.files} canEdit={d.editable} onDone={() => setReload((n) => n + 1)} />}
          {r && r.kind === "TASK" && (
            <Subtasks rows={p.subtasks} canAdd={p.canSubtask && r.depth < MAX_DEPTH} saved={p.saved} onOpen={p.onOpen}
              onAdd={(t) => { const e = p.onAddSubtask(t); setErr(e); return !e; }}
              onToggle={(c) => { const e = p.onEditRow(c.id, "status", c.status === "COMPLETE" ? "In Progress" : "Complete"); setErr(e); }} />)}
          {d.kind !== "SECTION" && (
            <RelationsPanel taskId={d.id} taskLabel={d.ref ?? "this task"} waitsOn={d.waitsOn} blocks={d.blocks} customer={d.customer} links={d.links}
              places={d.places} canEdit={d.editable} autoDefault={d.autoDefault} onOpen={p.onOpen} onChanged={() => setReload((n) => n + 1)} />)}
          {!r && d.children.length > 0 && (
            <section className="tp-sec">
              <h6>{d.kind === "SECTION" ? "Tasks" : "Subtasks"} · {d.children.length}</h6>
              <ul className="rel-list">
                {d.children.map((c) => (
                  <li key={c.id} className={c.status === "COMPLETE" ? "done" : ""}>
                    <a href="#" onClick={(e) => { e.preventDefault(); p.onOpen(c.id); }}><b>{c.ref ?? ""}</b> {c.title}</a>
                    <span className="muted small"> · {STATUS_LABEL[c.status as keyof typeof STATUS_LABEL] ?? c.status} · {Math.round(c.pct * 100)}%</span>
                  </li>))}
              </ul>
            </section>)}
          {d.kind !== "SECTION" && <section className="tp-sec"><h6>Tags</h6><TagEditor key={d.id} entity="TASK" id={d.id} tags={d.tags} options={d.allTags} canEdit={d.canTag} /></section>}
          <details className="tp-sec tp-more">
            <summary>More Details</summary>
            <dl className="kv">
              <dt>Stream</dt><dd>{d.stream}</dd>
              <dt>Module</dt><dd>{d.module}</dd>
              {d.kind !== "SECTION" && <>
                <dt>Milestone</dt><dd>{d.milestone ?? "–"}</dd>
                <dt>Assigned To</dt><dd>{d.assignees.length ? d.assignees.join(", ") : d.owner ?? "–"}</dd>
                <dt>Co-owner</dt><dd>{d.coOwner ?? "–"}</dd>
                <dt>Side</dt><dd>{d.side || "–"}</dd>
                <dt>Effort</dt><dd>{d.effortDays != null ? `${d.effortDays} days` : "–"}</dd>
                <dt>Activity</dt><dd>{d.activity ?? "–"}</dd>
                <dt>FRD</dt><dd>{d.frd ? `${d.frd.code} · ${d.frd.title}` : "–"}</dd>
                <dt>Gaps</dt><dd>{d.gaps.length ? d.gaps.map((g) => `${g.code} · ${g.title}`).join("; ") : "–"}</dd>
              </>}
            </dl>
          </details>
        </>)}
      </div>
    </aside>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

/** One field: shows the grid's text, commits on Enter or when it loses focus; type-to-filter list when it has picks. */
function TextField({ label, value, onCommit, readOnly, picks, placeholder, narrow, className, title }: {
  label: string; value: string; onCommit: (t: string) => boolean; readOnly?: boolean; picks?: Pick[] | null; placeholder?: string; narrow?: boolean; className?: string; title?: string;
}) {
  const [text, setText] = useState(value);
  const listId = useId();
  const commit = () => { if (text.trim() !== value.trim() && !onCommit(text)) setText(value); };
  return (<>
    <input className={[className, narrow ? "tp-narrow" : ""].filter(Boolean).join(" ") || undefined} aria-label={label} value={text} readOnly={readOnly} placeholder={readOnly ? "" : placeholder}
      title={title} list={picks && !readOnly ? listId : undefined} autoComplete="off"
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape" && text !== value) { e.preventDefault(); setText(value); } }} />
    {picks && !readOnly && <datalist id={listId}>{picks.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</datalist>}
  </>);
}

/** The task's description, saved when the box loses focus (through the grid when the task is in it). */
function Description({ text, canEdit, onSave, note: hint }: { text: string; canEdit: boolean; onSave: (t: string) => Promise<string | null>; note?: string }) {
  const [v, setV] = useState(text);
  const [note, setNote] = useState<{ t: string; bad?: boolean } | null>(null);
  const [busy, start] = useTransition();
  const saved = useRef(text);
  const save = () => {
    if (v === saved.current) return;
    start(async () => {
      const e = await onSave(v);
      if (!e) { saved.current = v; setNote({ t: hint ?? "Saved." }); } else setNote({ t: e, bad: true });
    });
  };
  return (
    <section className="tp-sec">
      <h6>Description {busy && <span className="muted small">Saving…</span>}{note && !busy && <span className={`small ${note.bad ? "err" : "ok"}`}>{note.t}</span>}</h6>
      {canEdit
        ? <textarea className="tp-desc" value={v} onChange={(e) => { setV(e.target.value); setNote(null); }} onBlur={save} placeholder="What is this task about? Notes, scope, acceptance…" rows={4} />
        : <p className="tp-desc-ro">{text || <span className="muted">No description.</span>}</p>}
    </section>
  );
}

/** Gap IDs as chips: × removes one, the box adds one more (type to filter the FRD's gaps). */
function GapChips({ value, picks, readOnly, onSet }: { value: string; picks: Pick[]; readOnly: boolean; onSet: (t: string) => boolean }) {
  const codes = gapCodes(value);
  const [text, setText] = useState("");
  const listId = useId();
  const tip = new Map(picks.map((x) => [x.value.toUpperCase(), x.label]));
  const add = () => { const t = text.trim(); if (!t) return; if (onSet([...codes, t].join(", "))) setText(""); };
  return (
    <span className="tp-chips">
      {codes.map((c) => (
        <span key={c} className="tp-chip" title={tip.get(c) ?? c}>{c}
          {!readOnly && <button type="button" aria-label={`Remove ${c}`} onClick={() => onSet(codes.filter((x) => x !== c).join(", "))}>×</button>}</span>))}
      {!codes.length && readOnly && <span className="muted">None</span>}
      {!readOnly && (<>
        <input className="tp-narrow" aria-label="Add a Gap ID" placeholder={codes.length ? "+ Gap ID" : "Add Gap ID"} list={listId} value={text} autoComplete="off"
          onChange={(e) => setText(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <datalist id={listId}>{picks.filter((x) => !codes.includes(x.value.toUpperCase())).map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</datalist>
      </>)}
    </span>
  );
}

/** Files on the task: open or download each, and attach more (button or drop a file on the box). */
function Files({ taskId, files, canEdit, onDone }: { taskId: string; files: TaskPaneData["files"]; canEdit: boolean; onDone: () => void }) {
  const [kind, setKind] = useState("REFERENCE");
  const [note, setNote] = useState<{ t: string; bad?: boolean } | null>(null);
  const [busy, start] = useTransition();
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const send = (list: FileList | null) => {
    const fs = list ? [...list] : []; if (!fs.length) return;
    start(async () => {
      const out: string[] = [];
      for (const f of fs) {
        const fd = new FormData(); fd.set("taskId", taskId); fd.set("kind", kind); fd.set("file", f);
        const r = await attachTaskFile(fd).catch(() => ({ ok: false as const, error: `${f.name} could not be uploaded.` }));
        if (!r.ok) { setNote({ t: r.error, bad: true }); if (pick.current) pick.current.value = ""; onDone(); return; }
        out.push(f.name);
      }
      setNote({ t: out.length > 1 ? `${out.length} files attached.` : "File attached." });
      if (pick.current) pick.current.value = "";
      onDone();
    });
  };
  return (
    <section className={`tp-sec tp-files${over ? " over" : ""}`}
      onDragOver={canEdit ? (e) => { e.preventDefault(); setOver(true); } : undefined} onDragLeave={() => setOver(false)}
      onDrop={canEdit ? (e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); } : undefined}>
      <h6>Files · {files.length} {busy && <span className="muted small">Uploading…</span>}{note && !busy && <span className={`small ${note.bad ? "err" : "ok"}`}>{note.t}</span>}</h6>
      <ul className="rel-list">
        {files.map((f) => (
          <li key={f.id}>
            {f.versionId ? <a href={`/api/documents/${f.versionId}?inline=1`} target="_blank" rel="noreferrer">📄 {f.fileName}</a> : <span>{f.title}</span>}
            <span className="muted small"> · v{f.version}{f.uploadedAt ? ` · ${f.uploadedAt}` : ""}</span>
            {f.versionId && <a className="small" href={`/api/documents/${f.versionId}`}>Download</a>}
          </li>))}
        {!files.length && <li className="muted small">No files yet.{canEdit ? " Drop a file here, or use Attach File." : ""}</li>}
      </ul>
      {canEdit && (
        <div className="tp-attach">
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of file">
            <option value="REFERENCE">Reference Document</option><option value="FRD">FRD</option><option value="SOLUTION">Solution Document</option><option value="EVIDENCE">Evidence</option><option value="OTHER">Other</option>
          </select>
          <button type="button" className="btn sm" disabled={busy} onClick={() => pick.current?.click()}>📎 Attach File</button>
          <input ref={pick} type="file" multiple hidden onChange={(e) => send(e.currentTarget.files)} aria-label="Choose files to attach" />
        </div>)}
    </section>
  );
}

/** Asana-style subtasks: tick to complete, click to open in the pane, type a name and Enter to add one (it saves with the grid). */
function Subtasks({ rows, canAdd, saved, onOpen, onAdd, onToggle }: {
  rows: GridRow[]; canAdd: boolean; saved: (id: string) => boolean; onOpen: (id: string) => void; onAdd: (t: string) => boolean; onToggle: (r: GridRow) => void;
}) {
  const [text, setText] = useState("");
  const done = rows.filter((r) => r.status === "COMPLETE").length;
  const add = () => { const t = text.trim(); if (t && onAdd(t)) setText(""); };
  return (
    <section className="tp-sec tp-subs">
      <h6>Subtasks{rows.length ? ` · ${done}/${rows.length} done` : ""}</h6>
      <ul className="rel-list">
        {rows.map((c) => (
          <li key={c.id} className={c.status === "COMPLETE" ? "done" : ""}>
            <input type="checkbox" checked={c.status === "COMPLETE"} aria-label={`Complete ${c.title}`} onChange={() => onToggle(c)} />
            {saved(c.id)
              ? <a href="#" onClick={(e) => { e.preventDefault(); onOpen(c.id); }}>{c.title || <em className="muted">No name</em>}</a>
              : <span>{c.title} <em className="muted small">saving…</em></span>}
            <span className="muted small"> · {c.owner ?? "No owner"}{c.plannedEnd ? ` · due ${cellText(c, "plannedEnd")}` : ""}</span>
          </li>))}
        {!rows.length && <li className="muted small">No subtasks yet.</li>}
      </ul>
      {canAdd && (
        <input className="tp-addsub" value={text} placeholder="+ Add a subtask (type a name, Enter)" aria-label="New subtask name" maxLength={500}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />)}
    </section>
  );
}
