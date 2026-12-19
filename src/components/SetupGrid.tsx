"use client";
// Excel-like setup grid (Setup › Streams, Modules, Milestones): type in cells, paste a block copied from Excel (with or
// without its header row), or read the same sheet from an .xlsx. Nothing is saved until Save; rows match by Pulse ID
// or name/code on the server, so pasting the same block twice doesn't duplicate anything.
import { HelpTip } from "@/components/HelpTip";
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseTsv, rowsFromMatrix, SETUP_COLUMNS, tidy, type SetupKind } from "@/lib/setupColumns";
import { readSetupSheet, saveSetupGrid, type GridRow } from "@/server/programs/setupGrid";

type Props = {
  program: string;
  kind: SetupKind;
  rows: GridRow[];
  /** read-only cross-check cells per Pulse ID, under statHeads */
  stats?: Record<string, (string | { text: string; cls?: string })[]>;
  statHeads?: string[];
  totals?: (string | { text: string; cls?: string })[];
  lists?: Partial<Record<string, string[]>>;
  /** Streams grid: each stream's modules and sub-modules, shown indented under it (read-only; added with + Module). */
  sub?: Record<string, { id: string; code: string; name: string; depth: number }[]>;
  templateHref: string;
  readOnly?: boolean;
};

const blank = (): GridRow => ({});
/** At least 10 rows to type into (Manas 19 Dec: at least 5, grid down to the bottom), and always one blank row after the last filled one. */
const withBlanks = (rows: GridRow[]): GridRow[] => [...rows, ...Array.from({ length: Math.max(1, 10 - rows.length) }, blank)];
const key = (kind: SetupKind, r: GridRow) => (kind === "streams" ? r.name : kind === "modules" ? r.code?.toUpperCase() : `${r.code}|${r.stream}|${r.module}`)?.toLowerCase() ?? "";

export function SetupGrid({ program, kind, rows: initial, stats = {}, statHeads = [], totals, lists = {}, templateHref, readOnly, sub }: Props) {
  const cols = SETUP_COLUMNS[kind];
  const [rows, setRows] = useState<GridRow[]>(withBlanks(initial));
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);

  const set = (i: number, k: string, v: string) => {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
    setDirty(true);
  };

  /** Merge incoming rows: same Pulse ID or same name/code updates that row, the rest are added at `at`. */
  function merge(incoming: GridRow[], at: number | null) {
    setRows((rs) => {
      const out = rs.filter((r) => r.id || Object.values(r).some((v) => v?.trim()));
      let pos = at == null ? out.length : Math.min(at, out.length);
      for (const n of incoming) {
        const hit = out.findIndex((r) => (n.id && r.id === n.id) || (key(kind, n) && key(kind, r) === key(kind, n)));
        if (hit >= 0) { const id = out[hit].id ?? n.id; out[hit] = { ...out[hit], ...n }; if (id) out[hit].id = id; }
        else out.splice(pos++, 0, n);
      }
      return [...out, blank()];
    });
    setDirty(true);
  }

  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, i: number, c: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.trim())) return; // a single value: let the input take it
    e.preventDefault();
    const m = parseTsv(text);
    const withHeader = rowsFromMatrix(kind, m, c);
    const fromHeader = withHeader.length < m.filter((r) => r.some((x) => x.trim())).length; // header row was recognised
    if (fromHeader) { merge(withHeader, i); setMsg({ ok: true, text: `${withHeader.length} pasted rows matched by their headings. Check them, then Save.`, errors: [] }); return; }
    // no header: write the block cell by cell from where it was pasted
    setRows((rs) => {
      const out = [...rs];
      m.forEach((line, di) => {
        const r = { ...(out[i + di] ?? blank()) };
        line.forEach((v, dc) => { const col = cols[c + dc]; if (col) r[col.key] = v.trim(); });
        out[i + di] = tidy(kind, r);
      });
      if (Object.values(out[out.length - 1]).some((v) => v)) out.push(blank());
      return out;
    });
    setDirty(true);
    setMsg({ ok: true, text: `${m.length} pasted rows. Check them, then Save.`, errors: [] });
  }

  // Dropdown cells (Stream, Parent, Module, Lead): our own type-to-filter list, drawn over the page so it is never
  // clipped by the grid (Manas 19 Dec: "dropdowns are not showing properly and give an option to type").
  const [combo, setCombo] = useState<{ i: number; c: number; hi: number; top: number; left: number; width: number; all: boolean } | null>(null);
  const options = (i: number, c: number, all: boolean) => {
    const list = lists[cols[c].key] ?? [];
    const q = (rows[i]?.[cols[c].key] ?? "").trim().toLowerCase();
    if (all || !q) return list;
    const starts = list.filter((x) => x.toLowerCase().startsWith(q)), has = list.filter((x) => !x.toLowerCase().startsWith(q) && x.toLowerCase().includes(q));
    return [...starts, ...has];
  };
  function openCombo(el: HTMLInputElement, i: number, c: number, all = false) {
    if (readOnly || !lists[cols[c].key]?.length) return;
    const r = el.getBoundingClientRect();
    setCombo({ i, c, hi: 0, top: r.bottom + 2, left: r.left, width: Math.max(r.width, 220), all });
  }
  useEffect(() => {
    if (!combo) return;
    const close = (e: Event) => { if (!(e.target instanceof Element && e.target.closest(".sg-combo"))) setCombo(null); };
    window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [combo]);
  function pick(v: string) {
    if (!combo) return;
    set(combo.i, cols[combo.c].key, v);
    setCombo(null);
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>, i: number, c: number) {
    if (combo && combo.i === i && combo.c === c) {
      const opts = options(i, c, combo.all);
      if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); setCombo({ ...combo, hi: Math.min(combo.hi + 1, opts.length - 1) }); return; }
      if (e.key === "ArrowUp" && opts.length) { e.preventDefault(); setCombo({ ...combo, hi: Math.max(combo.hi - 1, 0) }); return; }
      if (e.key === "Escape") { e.preventDefault(); setCombo(null); return; }
      if ((e.key === "Enter" || e.key === "Tab") && opts[combo.hi] && (rows[i]?.[cols[c].key] ?? "").trim()) { pick(opts[combo.hi]); if (e.key === "Tab") return; }
    } else if (e.key === "ArrowDown" && e.altKey) { e.preventDefault(); openCombo(e.currentTarget, i, c, true); return; }
    const move = (di: number, dc: number) => {
      const el = document.querySelector<HTMLInputElement>(`[data-sg="${kind}:${i + di}:${c + dc}"]`);
      if (el) { e.preventDefault(); el.focus(); el.select(); }
    };
    if (e.key === "Enter" || (e.key === "ArrowDown" && !e.altKey)) {
      if (i === rows.length - 1 && e.key === "Enter") { setRows((rs) => [...rs, blank()]); setTimeout(() => move(1, 0), 0); e.preventDefault(); return; }
      move(1, 0);
    } else if (e.key === "ArrowUp") move(-1, 0);
  }

  // Auto-save (Manas 19 Dec: "auto-save when I am typing"): 1.5 s after the last edit, once every filled row has its
  // required cells. Each save hands back the Pulse ID per row, so a name still being typed updates the same record
  // instead of adding a second one; rows the server refused stay on screen, never wiped by the refresh.
  const rev = useRef(0);
  useEffect(() => { rev.current++; }, [rows]);
  const saving = useRef(false);
  const waiting = useMemo(() => {
    const req = cols.filter((c) => c.required);
    const i = rows.findIndex((r) => !r._del && Object.entries(r).some(([k, v]) => k !== "id" && v?.trim()) && req.some((c) => !r[c.key]?.trim()));
    if (i < 0) return "";
    return `Row ${i + 1} needs ${req.filter((c) => !rows[i][c.key]?.trim()).map((c) => c.label).join(" and ")} before it saves.`;
  }, [rows, cols]);
  function save(auto = false, done?: (ok: boolean) => void) {
    if (saving.current || (auto && waiting)) { done?.(false); return; }
    const sent = rows, at = rev.current;
    saving.current = true;
    start(async () => {
      const r = await saveSetupGrid(program, kind, sent);
      saving.current = false;
      const quiet = auto && r.ok && !r.errors.length;
      setMsg(quiet ? null : { ok: r.ok, text: r.message, errors: r.errors });
      if (quiet) setSavedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      const ids = r.ids ?? [];
      const removed = (i: number) => r.ok && !!sent[i]?._del && !r.errors.some((e) => e.includes("so it stays"));
      if (sent.some((x, i) => (!x.id && ids[i]) || removed(i))) {
        setRows((rs) => withBlanks(rs.map((x, i) => (!x.id && ids[i] && sent[i] && !sent[i]._del ? { ...x, id: ids[i]! } : x))
          .filter((x, i) => !removed(i)).filter((x) => x.id || Object.values(x).some((v) => v?.trim()))));
      }
      if (r.ok && !r.errors.length && rev.current === at) setDirty(false);
      done?.(r.ok && !r.errors.length);
      if (r.ok) router.refresh();
    });
  }
  const [savedAt, setSavedAt] = useState("");

  // Excel-style fill handle: the small square at the bottom-right of the selected cell; drag it up or down to copy
  // the cell's value into those rows, or double-click it to fill down to the last filled row.
  const [cur, setCur] = useState<{ i: number; c: number } | null>(null);
  const [fillTo, setFillTo] = useState<number | null>(null);
  function fill(from: { i: number; c: number }, to: number) {
    const k = cols[from.c].key;
    setRows((rs) => {
      const v = rs[from.i]?.[k] ?? "";
      const out = rs.map((r, j) => (j !== from.i && j >= Math.min(from.i, to) && j <= Math.max(from.i, to) ? { ...r, [k]: v } : r));
      return Object.values(out[out.length - 1]).some((x) => x) ? [...out, blank()] : out;
    });
    setDirty(true);
  }
  function startFill(e: React.MouseEvent) {
    if (!cur) return;
    e.preventDefault();
    const from = cur;
    const rowAt = (ev: MouseEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("tr")?.querySelector<HTMLInputElement>(`[data-sg^="${kind}:"]`);
      return el ? Number(el.dataset.sg!.split(":")[1]) : null;
    };
    let last = from.i;
    const move = (ev: MouseEvent) => { const r = rowAt(ev); if (r != null) { last = r; setFillTo(r); } };
    const up = () => {
      document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
      setFillTo(null);
      if (last !== from.i) fill(from, last);
    };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  }
  function fillDown() {
    if (!cur) return;
    let last = -1;
    rows.forEach((r, j) => { if (Object.entries(r).some(([k, v]) => k !== "id" && k !== cols[cur.c].key && v?.trim())) last = j; });
    if (last > cur.i) fill(cur, last);
  }
  const inFill = (i: number, c: number) => cur && fillTo != null && c === cur.c && i !== cur.i && i >= Math.min(cur.i, fillTo) && i <= Math.max(cur.i, fillTo);
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  // the wizard's Save / Next buttons (WizardNav) ask the grid to save
  useEffect(() => {
    const on = (e: Event) => saveRef.current(false, (e as CustomEvent<(ok: boolean) => void>).detail);
    window.addEventListener("pulse:grid-save", on);
    return () => window.removeEventListener("pulse:grid-save", on);
  }, []);
  useEffect(() => {
    if (!dirty || readOnly) return;
    const tm = setTimeout(() => saveRef.current(true), 1500);
    return () => clearTimeout(tm);
  }, [rows, dirty, readOnly]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function readFile(f: File) {
    const fd = new FormData();
    fd.set("program", program); fd.set("kind", kind); fd.set("file", f);
    start(async () => {
      const r = await readSetupSheet(fd);
      setMsg({ ok: r.ok, text: r.message, errors: r.errors });
      if (r.ok && r.rows) merge(r.rows, null);
      if (file.current) file.current.value = "";
    });
  }

  // keep server rows in step after a save (router.refresh brings new props)
  const sig = useMemo(() => JSON.stringify(initial), [initial]);
  const [lastSig, setLastSig] = useState(sig);
  // New server rows (after a save, an import or + in the hierarchy) merge in place by Pulse ID: rows never move under
  // the cursor, typing is never overwritten, and records added elsewhere are appended after the last filled row.
  if (sig !== lastSig) {
    setLastSig(sig);
    setRows((rs) => {
      const srv = new Map(initial.map((r) => [r.id, r]));
      const out = rs.filter((r) => !r.id || srv.has(r.id) || dirty).map((r) => (r.id && !dirty && srv.has(r.id) ? { ...srv.get(r.id)! } : r));
      const have = new Set(out.map((r) => r.id).filter(Boolean));
      const add = initial.filter((r) => !have.has(r.id));
      if (!add.length) return out;
      let last = -1;
      out.forEach((r, i) => { if (r.id || Object.values(r).some((v) => v?.trim())) last = i; });
      return withBlanks([...out.slice(0, last + 1), ...add, ...out.slice(last + 1).filter((r) => Object.values(r).some((v) => v?.trim()))]);
    });
  }

  const statCell = (x: string | { text: string; cls?: string } | undefined, k: number) =>
    typeof x === "object" && x ? <td key={`s${k}`} className={`num sg-stat ${x.cls ?? ""}`}>{x.text}</td> : <td key={`s${k}`} className="num sg-stat">{x ?? ""}</td>;

  return (
    <div className="sg" data-dirty={dirty ? "true" : "false"}>
      {!readOnly && (
        <div className="sg-bar">
          <button type="button" className="btn primary sg-save" onClick={() => save()} disabled={pending || !dirty} aria-busy={pending}>{pending ? "Saving…" : dirty ? "Save" : "Saved"}</button>
          <button type="button" className="btn" onClick={() => { setRows((rs) => [...rs, blank()]); setDirty(true); }}>Add Row</button>
          <label className="btn">Import From Excel<input ref={file} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} /></label>
          <a className="btn" href={templateHref}>Download Template</a>
          <HelpTip title="Grid tips" align="left" items={[
            "Type, or copy cells in Excel and paste them into any cell; include the heading row to match columns by name.",
            "Drag the corner square to copy a value up or down; double-click it to fill down.",
            "Lists: type to filter, ↑/↓ and Enter to choose. Dates: DDMM or DD-MM-YY. Changes save on their own.",
          ]} />
          <span className={`small sg-state${waiting ? " warn" : ""}`} role="status">{waiting || (pending ? "Saving…" : dirty ? "Unsaved changes, saving shortly…" : savedAt ? `All changes saved (${savedAt}).` : "")}</span>
        </div>)}
      {msg && (
        <div className={`notice ${msg.ok ? "ok" : "err"}`}>{msg.text}
          {msg.errors.length > 0 && <ul className="sg-errs">{msg.errors.slice(0, 15).map((e) => <li key={e}>{e}</li>)}{msg.errors.length > 15 && <li>and {msg.errors.length - 15} more</li>}</ul>}
        </div>)}
      {combo && (() => {
        const opts = options(combo.i, combo.c, combo.all);
        return opts.length > 0 && (
          <ul className="sg-combo" role="listbox" style={{ top: combo.top, left: combo.left, minWidth: combo.width }}>
            {opts.slice(0, 200).map((x, k) => (
              <li key={x} role="option" aria-selected={k === combo.hi} className={k === combo.hi ? "on" : undefined}
                onMouseDown={(e) => { e.preventDefault(); pick(x); }} onMouseEnter={() => setCombo({ ...combo, hi: k })}>{x}</li>))}
          </ul>);
      })()}
      <div className="table-scroll sg-scroll">
        <table className="sg-table">
          <thead>
            <tr>
              <th className="sg-n">#</th>
              {cols.map((c) => <th key={c.key} style={{ minWidth: c.width }} title={c.note}>{c.label}{c.required ? <span className="req"> *</span> : <small className="muted"> (optional)</small>}</th>)}
              {statHeads.map((h) => <th key={h} className="num sg-stat">{h}</th>)}
              {!readOnly && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (<Fragment key={i}>
              <tr className={r._del ? "sg-del" : ""}>
                <td className="sg-n small muted" title={r.id ? `Pulse ID ${r.id}` : "New row"}>{i + 1}{!r.id && Object.values(r).some((v) => v) ? <span className="sg-new">new</span> : null}</td>
                {cols.map((c, ci) => (
                  <td key={c.key} className={[ci === 0 && sub && r.id ? "sg-has-add" : "", inFill(i, ci) ? "sg-filling" : "", cur?.i === i && cur.c === ci ? "sg-cur" : ""].filter(Boolean).join(" ") || undefined}>
                    {ci === 0 && sub && r.id && !r._del && !readOnly && (
                      <button type="button" className="sg-addmod" title={`Add a module inside ${r.name}`}
                        onClick={() => window.dispatchEvent(new CustomEvent("pulse:add-module", { detail: r.id }))}>+ Module</button>)}
                    <input data-sg={`${kind}:${i}:${ci}`} value={r[c.key] ?? ""} readOnly={readOnly} aria-label={`${c.label} row ${i + 1}`}
                      role={lists[c.key] ? "combobox" : undefined} aria-expanded={lists[c.key] ? combo?.i === i && combo.c === ci : undefined} autoComplete="off" inputMode={c.kind === "number" ? "decimal" : undefined}
                      placeholder={c.kind === "date" ? "DDMM" : undefined}
                      className={c.kind === "number" ? "num" : undefined}
                      onChange={(e) => { set(i, c.key, e.target.value); if (lists[c.key]) openCombo(e.currentTarget, i, ci); }}
                      onClick={(e) => { if (lists[c.key]) openCombo(e.currentTarget, i, ci, true); }} onBlur={() => setCombo(null)} onPaste={(e) => onPaste(e, i, ci)} onKeyDown={(e) => onKey(e, i, ci)} onFocus={() => setCur({ i, c: ci })} />
                    {!readOnly && lists[c.key] && <button type="button" tabIndex={-1} className="sg-caret" aria-label={`Show ${c.label} list`}
                      onMouseDown={(e) => { e.preventDefault(); const el = e.currentTarget.parentElement!.querySelector("input")!; el.focus(); if (combo?.i === i && combo.c === ci) setCombo(null); else openCombo(el, i, ci, true); }}>▾</button>}
                    {!readOnly && cur?.i === i && cur.c === ci && (
                      <span className="sg-fill" title="Drag up or down to copy this value; double-click to fill down" onMouseDown={startFill} onDoubleClick={fillDown} />)}
                  </td>))}
                {statHeads.map((_, k) => statCell(r.id ? stats[r.id]?.[k] : undefined, k))}
                {!readOnly && (
                  <td className="sg-x">
                    {(r.id || Object.values(r).some((v) => v)) && (
                      <button type="button" className="btn sm" title={r._del ? "Keep this row" : "Remove this row when saving (only if nothing hangs off it)"}
                        onClick={() => { if (r.id) set(i, "_del", r._del ? "" : "1"); else setRows((rs) => rs.filter((_, j) => j !== i)); setDirty(true); }}>
                        {r._del ? "Keep" : "✕"}
                      </button>)}
                  </td>)}
              </tr>
              {sub && r.id && (sub[r.id] ?? []).map((m) => (
                <tr key={m.id} className="sg-sub">
                  <td className="sg-n" />
                  <td colSpan={cols.length} style={{ paddingLeft: 10 + m.depth * 20 }}>
                    <span className="st-tag">{m.depth > 1 ? "Sub-module" : "Module"}</span><b>{m.code}</b> {m.name}
                  </td>
                  {statHeads.map((_, k) => <td key={k} className="sg-stat" />)}
                  {!readOnly && <td className="sg-x" />}
                </tr>))}
            </Fragment>))}
          </tbody>
          {totals && (
            <tfoot><tr className="total"><td /><td colSpan={cols.length}><b>Program Total</b></td>{totals.map((x, k) => statCell(x, k))}{!readOnly && <td />}</tr></tfoot>)}
        </table>
      </div>
    </div>
  );
}
