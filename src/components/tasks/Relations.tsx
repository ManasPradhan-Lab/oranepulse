"use client";
// Task relations UI (Manas, 18 Dec): "why it's waiting" first, what it holds up, and where else it is shown.
// RelationDialog is shared by the task page and the grid's right-click menu. Lists take Up/Down/Enter/Esc.
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { addDependency, linkTask, removeDependency, searchTasks, setAutoComplete, unlinkTask } from "@/server/tasks/relations";

export type Place = { type: "MODULE" | "MILESTONE"; id: string; label: string };
type Hit = Awaited<ReturnType<typeof searchTasks>>[number];
export type Mode = "blocker" | "blocks" | "link";

const STATUS: Record<string, string> = { NOT_STARTED: "Not Started", IN_PROGRESS: "In Progress", ON_HOLD: "On Hold", COMPLETE: "Complete" };

/** Search list with keyboard: type to filter, Up/Down to move, Enter to pick, Esc to close. */
function PickList<T>({ items, render, onPick, onClose, query, setQuery, placeholder, busy }: {
  items: T[]; render: (t: T) => React.ReactNode; onPick: (t: T) => void; onClose: () => void;
  query: string; setQuery: (q: string) => void; placeholder: string; busy?: boolean;
}) {
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState(items);
  if (prev !== items) { setPrev(items); setI(0); }
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="rel-pick">
      <input ref={ref} value={query} placeholder={placeholder} aria-label={placeholder}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
          else if (e.key === "Enter") { e.preventDefault(); if (items[i]) onPick(items[i]); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <ul role="listbox">
        {items.map((t, k) => (
          <li key={k} role="option" aria-selected={k === i} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onMouseDown={(e) => { e.preventDefault(); onPick(t); }}>{render(t)}</li>
        ))}
        {!items.length && <li className="muted">{busy ? "Searching…" : "Nothing found."}</li>}
      </ul>
    </div>
  );
}

/** Modal: add a blocker, add a task this one holds up, or link the task into another module or milestone. */
export function RelationDialog({ taskId, taskLabel, mode, places = [], autoDefault = true, onClose, onDone }: {
  taskId: string; taskLabel: string; mode: Mode; places?: Place[]; autoDefault?: boolean; onClose: () => void; onDone?: (note?: string) => void;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(autoDefault);
  const [err, setErr] = useState<string | null>(null);
  const [saving, start] = useTransition();

  useEffect(() => {
    if (mode === "link") return;
    let live = true;
    const h = setTimeout(async () => { setBusy(true); const r = await searchTasks(taskId, q); if (live) { setHits(r); setBusy(false); } }, 150);
    return () => { live = false; clearTimeout(h); };
  }, [q, taskId, mode]);

  const finish = (r: { ok: true; note?: string } | { ok: false; error: string }) => {
    if (!r.ok) { setErr(r.error); return; }
    router.refresh(); onDone?.(r.note); onClose();
  };
  const pickTask = (h: Hit) => start(async () => finish(await addDependency(
    mode === "blocker" ? { taskId, blockerId: h.id, autoComplete: auto, side: "waiting" } : { taskId: h.id, blockerId: taskId, autoComplete: auto, side: "blocker" })));
  const pickPlace = (p: Place) => start(async () => finish(await linkTask({ taskId, placeType: p.type, placeId: p.id })));
  const ql = q.trim().toLowerCase();
  const shownPlaces = places.filter((p) => !ql || p.label.toLowerCase().includes(ql)).slice(0, 30);
  const title = mode === "blocker" ? `${taskLabel} is waiting on…` : mode === "blocks" ? `${taskLabel} holds up…` : `Also show ${taskLabel} in…`;

  return (
    <div className="rel-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="rel-dlg" role="dialog" aria-modal="true" aria-label={title}>
        <header>{title}</header>
        {mode === "link" ? (
          <PickList items={shownPlaces} query={q} setQuery={setQ} placeholder="Module or milestone" onClose={onClose} onPick={pickPlace}
            render={(p) => <><span className="loz todo">{p.type === "MODULE" ? "Module" : "Milestone"}</span> {p.label}</>} />
        ) : (
          <>
            <PickList items={hits} query={q} setQuery={setQ} placeholder="Search tasks by ref, name or owner" onClose={onClose} onPick={pickTask} busy={busy}
              render={(h) => <><b>{h.ref ?? ""}</b> {h.title} <span className="muted small">· {h.module}{h.owner ? ` · ${h.owner}` : ""} · {STATUS[h.status]}</span></>} />
            <label className="small rel-auto">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{" "}
              {mode === "blocker" ? "Complete this task automatically when everything it waits on is complete" : "Complete that task automatically when this one (and its other blockers) complete"}
            </label>
          </>
        )}
        {mode === "link" && <p className="small muted">It stays one task: complete it anywhere and it is complete everywhere. Progress and payment count only in its home module and milestone.</p>}
        {err && <p className="err small">{err}</p>}
        <footer><span className="small muted">{saving ? "Saving…" : "↑↓ to move · Enter to pick · Esc to close"}</span><button className="btn sm" onClick={onClose}>Cancel</button></footer>
      </div>
    </div>
  );
}

export type DepRow = { id: string; other: { id: string; ref: string | null; title: string; status: string; owner: string | null; plannedEnd: string | null; late: boolean }; auto: boolean };
export type CustDep = { id: string; ref: string | null; description: string | null; owner: string | null; neededBy: string | null; late: boolean; href: string };
export type LinkRow = { type: "MODULE" | "MILESTONE"; id: string; label: string };

/** Task page panel: blockers first ("why it's waiting"), then what it holds up, then where else it is shown. */
export function RelationsPanel({ taskId, taskLabel, waitsOn, blocks, customer, links, places, canEdit, autoDefault, onOpen, onChanged }: {
  taskId: string; taskLabel: string; waitsOn: DepRow[]; blocks: DepRow[]; customer: CustDep[]; links: LinkRow[]; places: Place[]; canEdit: boolean; autoDefault: boolean;
  /** In the grid's task pane: open another task in the pane instead of going to its page. */
  onOpen?: (id: string) => void;
  /** In the grid's task pane: reload the pane after a change. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [, start] = useTransition();
  const run = (f: () => Promise<{ ok: true; note?: string } | { ok: false; error: string }>) => start(async () => {
    const r = await f();
    setNote(r.ok ? (r.note ? { text: r.note } : null) : { text: r.error, bad: true });
    if (onChanged) onChanged(); else router.refresh();
  });
  const open = waitsOn.filter((d) => d.other.status !== "COMPLETE");
  const waiting = open.length + customer.length;
  const row = (d: DepRow, side: "waits" | "blocks") => (
    <li key={d.id} className={d.other.status === "COMPLETE" ? "done" : ""}>
      <Link href={`/tasks/${d.other.id}`} onClick={onOpen ? (e) => { e.preventDefault(); onOpen(d.other.id); } : undefined}><b>{d.other.ref ?? ""}</b> {d.other.title}</Link>
      <span className="muted small"> · {d.other.owner ?? "No owner"} · {STATUS[d.other.status]}{d.other.plannedEnd ? ` · due ${d.other.plannedEnd}` : ""}</span>
      {d.other.late && d.other.status !== "COMPLETE" && <span className="loz late">Late</span>}
      {canEdit ? (
        <label className="small rel-autotoggle" title={side === "waits" ? "Complete this task automatically when everything it waits on is complete" : "That task completes automatically when this one completes"}>
          <input type="checkbox" checked={d.auto} onChange={(e) => run(() => setAutoComplete(d.id, e.target.checked))} /> Auto
        </label>
      ) : d.auto ? <span className="small muted"> · Auto</span> : null}
      {canEdit && <button className="btn link sm" aria-label="Remove dependency" onClick={() => run(() => removeDependency(d.id))}>Remove</button>}
    </li>
  );
  return (
    <section className="widget rel">
      <header>
        {waiting ? <>Why It&apos;s Waiting <span className="loz risk">Waiting on {waiting}</span></> : "Dependencies"}
        {canEdit && <span className="rel-add"><button className="btn sm" onClick={() => setMode("blocker")}>+ Waiting On</button><button className="btn sm" onClick={() => setMode("blocks")}>+ Holds Up</button></span>}
      </header>
      {note && <p className={`small ${note.bad ? "err" : "ok"}`}>{note.text}</p>}
      <ul className="rel-list">
        {customer.map((c) => (
          <li key={c.id}><Link href={c.href}><b>{c.ref ?? "Dependency"}</b> {c.description ?? ""}</Link>
            <span className="muted small"> · {c.owner ?? "Customer"}{c.neededBy ? ` · needed by ${c.neededBy}` : ""}</span>{c.late && <span className="loz late">Late</span>}</li>
        ))}
        {waitsOn.map((d) => row(d, "waits"))}
        {!waitsOn.length && !customer.length && <li className="muted">Not waiting on anything.</li>}
      </ul>
      <h6>Holds Up</h6>
      <ul className="rel-list">
        {blocks.map((d) => row(d, "blocks"))}
        {!blocks.length && <li className="muted">Nothing waits on this task.</li>}
      </ul>
      <h6>Also Shown In {canEdit && <button className="btn link sm" onClick={() => setMode("link")}>+ Link to Another Place</button>}</h6>
      <ul className="rel-list">
        {links.map((l) => (
          <li key={`${l.type}:${l.id}`}><span className="loz todo">{l.type === "MODULE" ? "Module" : "Milestone"}</span> {l.label}
            {canEdit && <button className="btn link sm" onClick={() => run(() => unlinkTask({ taskId, placeType: l.type, placeId: l.id }))}>Remove</button>}</li>
        ))}
        {!links.length && <li className="muted">Only in its home module.</li>}
      </ul>
      {mode && <RelationDialog taskId={taskId} taskLabel={taskLabel} mode={mode} places={places} autoDefault={autoDefault} onClose={() => setMode(null)} onDone={(n) => { setNote(n ? { text: n } : null); onChanged?.(); }} />}
    </section>
  );
}
