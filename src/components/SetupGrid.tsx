"use client";
// Excel-like setup grid (Setup › Streams, Modules, Milestones): type in cells, paste a block copied from Excel (with or
// without its header row), or read the same sheet from an .xlsx. Nothing is saved until Save; rows match by Pulse ID
// or name/code on the server, so pasting the same block twice doesn't duplicate anything.
import { useMemo, useRef, useState, useTransition } from "react";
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
  templateHref: string;
  readOnly?: boolean;
};

const blank = (): GridRow => ({});
const key = (kind: SetupKind, r: GridRow) => (kind === "streams" ? r.name : kind === "modules" ? r.code?.toUpperCase() : `${r.code}|${r.stream}|${r.module}`)?.toLowerCase() ?? "";

export function SetupGrid({ program, kind, rows: initial, stats = {}, statHeads = [], totals, lists = {}, templateHref, readOnly }: Props) {
  const cols = SETUP_COLUMNS[kind];
  const [rows, setRows] = useState<GridRow[]>(initial.length ? [...initial, blank()] : [blank(), blank(), blank()]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const listId = (k: string) => `sg-${kind}-${k}`;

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

  function onKey(e: React.KeyboardEvent<HTMLInputElement>, i: number, c: number) {
    const move = (di: number, dc: number) => {
      const el = document.querySelector<HTMLInputElement>(`[data-sg="${kind}:${i + di}:${c + dc}"]`);
      if (el) { e.preventDefault(); el.focus(); el.select(); }
    };
    if (e.key === "Enter" || (e.key === "ArrowDown" && !e.altKey)) {
      if (i === rows.length - 1 && e.key === "Enter") { setRows((rs) => [...rs, blank()]); setTimeout(() => move(1, 0), 0); e.preventDefault(); return; }
      move(1, 0);
    } else if (e.key === "ArrowUp") move(-1, 0);
  }

  function save() {
    start(async () => {
      const r = await saveSetupGrid(program, kind, rows);
      setMsg({ ok: r.ok, text: r.message, errors: r.errors });
      if (r.ok) { setDirty(false); router.refresh(); }
    });
  }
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
  if (sig !== lastSig && !dirty) { setLastSig(sig); setRows(initial.length ? [...initial, blank()] : [blank(), blank(), blank()]); }

  const statCell = (x: string | { text: string; cls?: string } | undefined, k: number) =>
    typeof x === "object" && x ? <td key={`s${k}`} className={`num sg-stat ${x.cls ?? ""}`}>{x.text}</td> : <td key={`s${k}`} className="num sg-stat">{x ?? ""}</td>;

  return (
    <div className="sg">
      {!readOnly && (
        <div className="sg-bar">
          <button type="button" className="btn primary" onClick={save} disabled={pending || !dirty} aria-busy={pending}>{pending ? "Working…" : "Save"}</button>
          <button type="button" className="btn" onClick={() => { setRows((rs) => [...rs, blank()]); setDirty(true); }}>Add Row</button>
          <label className="btn">Import From Excel<input ref={file} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} /></label>
          <a className="btn" href={templateHref}>Download Template</a>
          <span className="small muted">Type, or copy cells in Excel and paste them into any cell (with the heading row to match columns by name).{dirty ? " Unsaved changes." : ""}</span>
        </div>)}
      {msg && (
        <div className={`notice ${msg.ok ? "ok" : "err"}`}>{msg.text}
          {msg.errors.length > 0 && <ul className="sg-errs">{msg.errors.slice(0, 15).map((e) => <li key={e}>{e}</li>)}{msg.errors.length > 15 && <li>and {msg.errors.length - 15} more</li>}</ul>}
        </div>)}
      {Object.entries(lists).map(([k, v]) => <datalist key={k} id={listId(k)}>{v!.map((x) => <option key={x} value={x} />)}</datalist>)}
      <div className="table-scroll">
        <table className="sg-table">
          <thead>
            <tr>
              <th className="sg-n">#</th>
              {cols.map((c) => <th key={c.key} style={{ minWidth: c.width }} title={c.note}>{c.label}{c.required && <span className="req"> *</span>}</th>)}
              {statHeads.map((h) => <th key={h} className="num sg-stat">{h}</th>)}
              {!readOnly && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={r._del ? "sg-del" : ""}>
                <td className="sg-n small muted" title={r.id ? `Pulse ID ${r.id}` : "New row"}>{i + 1}{!r.id && Object.values(r).some((v) => v) ? <span className="sg-new">new</span> : null}</td>
                {cols.map((c, ci) => (
                  <td key={c.key}>
                    <input data-sg={`${kind}:${i}:${ci}`} value={r[c.key] ?? ""} readOnly={readOnly} aria-label={`${c.label} row ${i + 1}`}
                      list={lists[c.key] ? listId(c.key) : undefined} inputMode={c.kind === "number" ? "decimal" : undefined}
                      placeholder={c.kind === "date" ? "DDMM" : undefined}
                      className={c.kind === "number" ? "num" : undefined}
                      onChange={(e) => set(i, c.key, e.target.value)} onPaste={(e) => onPaste(e, i, ci)} onKeyDown={(e) => onKey(e, i, ci)} />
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
              </tr>))}
          </tbody>
          {totals && (
            <tfoot><tr className="total"><td /><td colSpan={cols.length}><b>Program Total</b></td>{totals.map((x, k) => statCell(x, k))}{!readOnly && <td />}</tr></tfoot>)}
        </table>
      </div>
    </div>
  );
}
