"use client";
// Setup › Streams and Modules: the program structure as a tree (stream > module > sub-module), with a small "+" on each
// node to add a child (Manas 19 Dec: "give small button to open in a hierarchy so I can add parent and child").
// Saves through the same saveSetupGrid action as the grids, one new row at a time; edits and removals stay in the grid.
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { saveSetupGrid } from "@/server/programs/setupGrid";
import { tidy } from "@/lib/setupColumns";

type Stream = { id: string; name: string; weightPct?: number };
type Mod = { id: string; code: string; name: string; streamId: string; parentId: string | null };
type Target = { kind: "stream" } | { kind: "module"; stream: Stream; parent?: Mod };

export function StructureView({ program, streams, modules, readOnly, children }: { program: string; streams: Stream[]; modules: Mod[]; readOnly?: boolean; children: ReactNode }) {
  const [tree, setTree] = useState(false);
  const [openAt, setOpenAt] = useState<string | null>(null);
  // "+ Module" on a stream row of the grid opens the hierarchy with that stream's add box ready
  useEffect(() => {
    const on = (e: Event) => { setOpenAt((e as CustomEvent<string>).detail); setTree(true); };
    window.addEventListener("pulse:add-module", on);
    return () => window.removeEventListener("pulse:add-module", on);
  }, []);
  return (
    <>
      <div className="seg sv-toggle" role="group" aria-label="View">
        <button type="button" className={`btn small${tree ? "" : " on"}`} onClick={() => setTree(false)}>Grid</button>
        <button type="button" className={`btn small${tree ? " on" : ""}`} onClick={() => setTree(true)} title="Streams, modules and sub-modules as a tree: add a parent or child with +">Hierarchy</button>
      </div>
      {tree ? <StructureTree key={openAt ?? ""} program={program} streams={streams} modules={modules} readOnly={readOnly} openAt={openAt} /> : children}
    </>
  );
}

function StructureTree({ program, streams, modules, readOnly, openAt }: { program: string; streams: Stream[]; modules: Mod[]; readOnly?: boolean; openAt?: string | null }) {
  const [open, setOpen] = useState<string | null>(openAt ?? null); // node id whose add box is open ("" = new stream)
  const [a, setA] = useState(""), [b, setB] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const begin = (id: string) => { setOpen(id); setA(""); setB(""); setMsg(null); };
  const add = (t: Target) => {
    if (t.kind === "stream") {
      if (!a.trim()) return;
      if (streams.some((s) => s.name.toLowerCase() === a.trim().toLowerCase())) { setMsg({ ok: false, text: `Stream "${a.trim()}" is already there.` }); return; }
      start(async () => done(await saveSetupGrid(program, "streams", [{ name: a.trim(), ...(b.trim() ? { weight: b.trim() } : {}) }])));
      return;
    }
    // Module: code + name; a name like "Project System (PS)" gives the code when the code box is blank.
    const name = b.trim(), code = (a.trim() || tidy("modules", { name }).code || "").toUpperCase();
    if (!code || !name) { setMsg({ ok: false, text: "Type a module code and a name." }); return; }
    if (modules.some((m) => m.code.toUpperCase() === code)) { setMsg({ ok: false, text: `Module code ${code} is already used.` }); return; }
    start(async () => done(await saveSetupGrid(program, "modules", [{ stream: t.stream.name, code, name, ...(t.parent ? { parent: t.parent.code } : {}) }])));
  };
  const done = (r: { ok: boolean; message: string; errors: string[] }) => {
    setMsg({ ok: r.ok && !r.errors.length, text: [r.message, ...r.errors].join(" ") });
    if (r.ok) { setOpen(null); router.refresh(); }
  };

  const box = (id: string, t: Target) => open === id && (
    <form className="st-add" onSubmit={(e) => { e.preventDefault(); add(t); }}>
      {t.kind === "stream"
        ? <>
            <input autoFocus value={a} onChange={(e) => setA(e.target.value)} placeholder="Stream name, e.g. SAP Stabilisation" aria-label="Stream name" />
            <input value={b} onChange={(e) => setB(e.target.value)} placeholder="Weight % (optional)" aria-label="Weight % (optional)" inputMode="decimal" className="st-code st-w" />
          </>
        : <>
            <input autoFocus value={b} onChange={(e) => setB(e.target.value)} placeholder={t.parent ? `Sub-module of ${t.parent.code}, e.g. Inventory` : "Module name, e.g. Materials Management"} aria-label="Module name" />
            <input value={a} onChange={(e) => setA(e.target.value.toUpperCase())} placeholder="Code" aria-label="Module code" className="st-code" maxLength={12} />
          </>}
      <button className="btn primary small" disabled={pending}>{pending ? "Adding…" : "Add"}</button>
      <button type="button" className="btn small" onClick={() => setOpen(null)}>Cancel</button>
    </form>
  );
  const plus = (id: string, label: string) => !readOnly && <button type="button" className="st-plus" title={label} aria-label={label} onClick={() => begin(id)}>+</button>;

  const branch = (s: Stream, parentId: string | null, depth: number): ReactNode => {
    const kids = modules.filter((m) => m.streamId === s.id && m.parentId === parentId).sort((x, y) => x.code.localeCompare(y.code));
    if (!kids.length) return null;
    return (
      <ul className="st-list">
        {kids.map((m) => (
          <li key={m.id}>
            <div className="st-node" style={{ paddingLeft: depth * 4 }}>
              <span className="st-tag">{depth > 1 ? "Sub-module" : "Module"}</span><b>{m.code}</b> {m.name}
              {plus(m.id, `Add a sub-module under ${m.code}`)}
            </div>
            {box(m.id, { kind: "module", stream: s, parent: m })}
            {branch(s, m.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="st">
      {msg && <p className={`notice ${msg.ok ? "ok" : "err"}`}>{msg.text}</p>}
      {!streams.length && <p className="small muted">No streams yet. Add the first one.</p>}
      <ul className="st-list st-root">
        {streams.map((s) => (
          <li key={s.id}>
            <div className="st-node st-stream"><span className="st-tag">Stream</span><b>{s.name}</b>{s.weightPct ? <span className="small muted">weight {s.weightPct}%</span> : null}{plus(s.id, `Add a module to ${s.name}`)}</div>
            {box(s.id, { kind: "module", stream: s })}
            {branch(s, null, 1)}
          </li>
        ))}
      </ul>
      {!readOnly && (open === "" ? box("", { kind: "stream" }) : <button type="button" className="btn small" onClick={() => begin("")}>+ Add Stream</button>)}
    </div>
  );
}
