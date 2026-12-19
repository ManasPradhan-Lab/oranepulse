"use client";
// Gap entry grid (Manas 19 Dec): one row per Gap, typed across like Excel. Tab/Enter/arrows move, a block copied from
// Excel pastes into the cells from the one clicked (a header row is skipped). Nothing is saved until Save.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ColOptions, ColResize, useColPrefs } from "@/components/grid/colPrefs";
import { useRouter } from "next/navigation";
import { parseTsv } from "@/lib/setupColumns";
import { saveGapGrid, type GapGridRow } from "@/server/delivery/gapGrid";
import { docName, matchDoc, type DocPick } from "@/lib/docMatch";
import { formatDate, parseDateInput } from "@/lib/dates";

type Col = { k: keyof GapGridRow; label: string; w: number; list?: string; long?: boolean };
// Order follows Manas's Gap register (19 Dec) so a block pasted from it lines up: Source Document, Gap ID, Area, AS-IS,
// TO-BE, Resolution, Priority, Status; then the Pulse fields. FRD (All Gaps only) is last.
const COLS: Col[] = [
  { k: "sourceDoc", label: "Source Document", w: 170, list: "gg-doc" },
  { k: "gapCode", label: "Gap ID *", w: 110 },
  { k: "area", label: "Area", w: 120 },
  { k: "asIs", label: "AS-IS", w: 220, long: true },
  { k: "toBe", label: "TO-BE", w: 220, long: true },
  { k: "resolution", label: "Resolution", w: 180, long: true },
  { k: "priority", label: "Priority", w: 80, list: "gg-prio" },
  { k: "status", label: "Status", w: 100, list: "gg-status" },
  { k: "title", label: "Requirement", w: 220 },
  { k: "owner", label: "Owner", w: 130, list: "gg-owner" },
  { k: "gapType", label: "Gap Type", w: 120, list: "gg-type", long: true },
  { k: "milestone", label: "Milestone", w: 90, list: "gg-ms" },
  { k: "due", label: "Due", w: 90 },
  { k: "detail", label: "Detail", w: 200, long: true },
  { k: "frd", label: "FRD", w: 120, list: "gg-frd" },
];
const HEAD = /^(frd|gap ?id|requirement|source ?doc)/i;
const blanks = (n: number): GapGridRow[] => Array.from({ length: n }, () => ({}));
/** Read-only facts about a saved Gap shown beside its row (the Requirements screen is the grid only, Manas 19 Dec). */
export type GapInfo = { stage: string; cls: string; sol: string; tasks: number; pct: number; href: string };
const INFO_W = { stage: 120, sol: 140, tasks: 70 };

export function GapGrid({ programId, frdId, frdRef, rows: initial, frds, milestones, owners, types, docs = [], info = {}, readOnly = false, prefsKey, openId }: {
  programId: string; frdId?: string; frdRef?: string; rows: GapGridRow[];
  frds: string[]; milestones: string[]; owners: string[]; types: string[]; docs?: DocPick[];
  info?: Record<string, GapInfo>; readOnly?: boolean; prefsKey: string; openId?: string;
}) {
  // Column widths (drag a header edge), Word Wrap and Reset to Default, kept per user (Manas 19 Dec)
  const prefs = useColPrefs(prefsKey);
  // the search box sits in the page's top strip and sends its text here
  const [q, setQ] = useState("");
  useEffect(() => {
    const on = (e: Event) => setQ(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("req-search", on);
    return () => window.removeEventListener("req-search", on);
  }, []);
  // Manas 19 Dec: the grid keeps the key fields; the long ones (AS-IS, TO-BE, Resolution, Gap Type, Detail) open in a
  // per-row dialog. "All register columns" shows every column in the register's order, for pasting a whole block.
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const cols = useMemo(() => COLS.filter((c) => (!frdId || c.k !== "frd") && (all || !c.long)), [frdId, all]);
  const longCols = COLS.filter((c) => c.long);
  const openRow = (i: number) => { setOpen(i); dlg.current?.showModal(); };
  const [rows, setRows] = useState<GapGridRow[]>(() => [...initial, ...(readOnly ? [] : blanks(Math.max(5, 15 - initial.length)))]);
  // Free-text search over every field, the Solution IDs and the stage; blank rows hide while searching
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const hit = (v?: string) => !!v && words.length > 0 && words.some((x) => v.toLowerCase().includes(x));
  const shown = useMemo(() => {
    return rows.map((r, i) => i).filter((i) => {
      if (!words.length) return true;
      const r = rows[i], inf = r.id ? info[r.id] : undefined;
      const hay = [...Object.values(r), inf?.stage, inf?.sol].filter(Boolean).join(" ").toLowerCase();
      return !!hay.trim() && words.every((w) => hay.includes(w));
    });
  }, [rows, words, info]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);

  const focus = (r: number, c: number) => {
    const el = box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-r="${r}"][data-c="${c}"]`);
    if (el) { el.focus(); el.select(); }
  };
  // the next or previous row on screen (search can hide rows)
  const step = (r: number, d: 1 | -1) => { const k = shown.indexOf(r); return shown[k + d] ?? (d > 0 && k === shown.length - 1 && !q ? r + 1 : -1); };
  // Word Wrap: cells become text areas that grow with their text
  useLayoutEffect(() => {
    if (!prefs.wrap) return;
    box.current?.querySelectorAll<HTMLTextAreaElement>("textarea.gg-ta").forEach((t) => { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; });
  });
  const set = (i: number, k: keyof GapGridRow, v: string) => {
    setRows((rs) => {
      const out = rs.map((r, j) => (j === i ? { ...r, [k]: v } : r));
      return i >= out.length - 2 ? [...out, ...blanks(5)] : out; // always room below
    });
    setDirty(true);
  };
  function onPaste(e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>, r: number, c: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    let m = parseTsv(text).filter((row) => row.some((x) => x.trim()));
    if (m.length && HEAD.test(m[0][0]?.trim() ?? "")) m = m.slice(1);
    setRows((rs) => {
      const out = [...rs];
      const k = shown.indexOf(r);
      m.forEach((cells, di) => {
        const at = shown[k + di] ?? (out.length - 1 + (k + di - shown.length + 1)); // past the last shown row: new rows at the end
        while (out.length <= at + 1) out.push({});
        const row = { ...out[at] };
        cells.forEach((v, dc) => { const col = cols[c + dc]; if (col) row[col.k] = v.trim(); });
        out[at] = row;
      });
      return [...out, ...blanks(3)];
    });
    setDirty(true);
  }
  function onKey(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, r: number, c: number) {
    if (e.key === "Enter" || (e.key === "ArrowDown" && !e.altKey)) { e.preventDefault(); focus(step(r, 1), c); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focus(step(r, -1), c); }
  }
  function save() {
    setMsg(null);
    start(async () => {
      const res = await saveGapGrid({ programId, frdId, rows: rows.map((r) => (frdId ? { ...r, frd: undefined } : r)) });
      if (!res.ok) { setMsg({ ok: false, text: "Nothing was saved. Fix these rows:", errors: res.errors }); return; }
      setDirty(false);
      setMsg({ ok: true, text: `Saved: ${res.added} new, ${res.updated} updated.`, errors: [] });
      router.refresh();
    });
  }
  const filled = rows.filter((r) => r.gapCode?.trim()).length;
  // Source Document: linked (blue) when the text names a file in Documents, else kept as plain text (amber).
  const srcCell = (v?: string) => {
    if (!v?.trim()) return {};
    const d = matchDoc(v, docs);
    return d ? { className: "gg-linked", title: `Linked to ${d.ref ? `${d.ref} · ` : ""}${docName(d)}` } : { className: "gg-unlinked", title: "Not found in Documents: kept as text" };
  };

  const w = (k: string, def: number) => prefs.widthOf(k, def);
  const head = (k: string, label: string, def: number, title?: string) => (
    <th key={k} title={title}>{label}<ColResize width={w(k, def)} label={label} onResize={(x) => prefs.setWidth(k, x)} /></th>
  );
  const showInfo = Object.keys(info).length > 0;
  const tableW = 34 + (showInfo ? 30 : 0) + cols.reduce((n, c) => n + w(c.k, c.w), 0) + (all ? 0 : w("more", 90)) + (showInfo ? w("stage", INFO_W.stage) + w("sol", INFO_W.sol) + w("tasks", INFO_W.tasks) : 0);

  const dueCell = (v?: string) => v?.trim() && !parseDateInput(v) ? { className: "gg-bad", title: "Not a date: type DDMM (1812), DD-MM-YY or 18 Dec" } : {};

  return (
    <div className="gg" ref={box}>
      <div className="gg-bar">
        <span className={`small gg-count${q ? " on" : " muted"}`}>{q ? `Search: ${shown.length} of ${filled} Gaps` : `${filled} Gaps`}</span>
        <ColOptions wrap={prefs.wrap} setWrap={prefs.setWrap} reset={prefs.reset} changed={prefs.changed} />
        <label className="small gg-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All register columns</label>
        <span className="grow" />
        {!readOnly && <span className="gg-actions">
          {dirty && <span className="small" style={{ color: "#ae2a19" }}>Unsaved changes</span>}
          <button type="button" className="btn sm" onClick={() => setRows((rs) => [...rs, ...blanks(10)])} disabled={!!q} title={q ? "Clear the search to add rows" : undefined}>+ 10 Rows</button>
          <button type="button" className="btn primary" onClick={save} disabled={pending || !dirty}>{pending ? "Saving…" : `Save ${filled} Gap${filled === 1 ? "" : "s"}`}</button>
        </span>}
      </div>
      {!readOnly && <p className="muted small gg-help">
        {frdRef ? `Gaps of ${frdRef}. ` : "Set the FRD on each row (last column). "}Type across like Excel, Enter goes down, or paste a block copied from Excel
        ({cols.map((c) => c.label.replace(" *", "")).join(", ")}). Source Document: <span className="gg-key-linked">blue</span> = linked to Documents, <span className="gg-key-unlinked">amber</span> = text only.{showInfo ? " ↗ opens a Gap's Solution IDs and tasks." : ""}
      </p>}
      {msg && (
        <div className={`flash ${msg.ok ? "good" : "bad"}`} role={msg.ok ? "status" : "alert"}>
          {msg.text}{msg.errors.length > 0 && <ul>{msg.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
      )}
      <div className="gg-scroll">
        <table className={`gg-table${prefs.wrap ? " wrap" : ""}`} data-nosort data-noexport style={{ width: tableW }}>
          <colgroup>
            <col style={{ width: 34 }} />{showInfo && <col style={{ width: 30 }} />}
            {cols.map((c) => <col key={c.k} style={{ width: w(c.k, c.w) }} />)}
            {!all && <col style={{ width: w("more", 90) }} />}
            {showInfo && <><col style={{ width: w("stage", INFO_W.stage) }} /><col style={{ width: w("sol", INFO_W.sol) }} /><col style={{ width: w("tasks", INFO_W.tasks) }} /></>}
          </colgroup>
          <thead><tr>
            <th className="gg-n">#</th>{showInfo && <th className="gg-open" title="Open the Gap: Solution IDs, tasks, stage" />}
            {cols.map((c) => head(c.k, c.label, c.w))}
            {!all && head("more", "More", 90, "AS-IS, TO-BE, Resolution, Gap Type, Detail")}
            {showInfo && <>{head("stage", "Stage", INFO_W.stage)}{head("sol", "Solution IDs", INFO_W.sol)}{head("tasks", "Tasks", INFO_W.tasks)}</>}
          </tr></thead>
          <tbody>
            {shown.map((i) => { const r = rows[i]; const inf = r.id ? info[r.id] : undefined; return (
              <tr key={i} className={`${r.id ? "old" : ""}${r.id && r.id === openId ? " on" : ""}`}>
                <td className="gg-n">{i + 1}</td>
                {showInfo && <td className="gg-open">{inf && <Link href={inf.href} title={`Open ${r.gapCode}: Solution IDs, tasks, stage`} scroll={false}>↗</Link>}</td>}
                {cols.map((c, j) => {
                  const cell = {
                    "data-r": i, "data-c": j, value: r[c.k] ?? "", "aria-label": `${c.label} row ${i + 1}`, readOnly,
                    placeholder: i === 0 && !r.gapCode && !readOnly ? ({ due: "DDMM", gapCode: "FG-PS-001", priority: "High" } as Record<string, string>)[c.k] : undefined,
                    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(i, c.k, e.target.value),
                    onPaste: (e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => onPaste(e, i, j),
                    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => onKey(e, i, j),
                    // Due is always a date (Manas 19 Dec): 1812 becomes 18-12-26 when you leave the cell
                    onBlur: c.k === "due" ? () => { const d = r.due?.trim() ? parseDateInput(r.due) : null; if (d && formatDate(d) !== r.due) set(i, "due", formatDate(d)); } : undefined,
                  };
                  return (
                    <td key={c.k} {...(c.k === "sourceDoc" ? srcCell(r.sourceDoc) : c.k === "due" ? dueCell(r.due) : {})} data-hit={hit(r[c.k]) || undefined}>
                      {prefs.wrap && !c.list ? <textarea className="gg-ta" rows={1} {...cell} /> : <input list={readOnly ? undefined : c.list} title={r[c.k] || undefined} {...cell} />}
                    </td>
                  );
                })}
                {!all && (
                  <td className="gg-more">
                    <button type="button" className={`btn sm${longCols.some((c) => r[c.k]?.trim()) ? " has" : ""}`} onClick={() => openRow(i)} title="AS-IS, TO-BE, Resolution, Gap Type, Detail">
                      {longCols.some((c) => r[c.k]?.trim()) ? "Details ✓" : "Details"}
                    </button>
                  </td>
                )}
                {showInfo && <>
                  <td className="gg-info">{inf && <span className={inf.cls}>{inf.stage}</span>}</td>
                  <td className="gg-info small" title={inf?.sol} data-hit={hit(inf?.sol) || undefined}>{inf?.sol || ""}</td>
                  <td className="gg-info nowrap">{inf && inf.tasks > 0 ? <><span className="req-bar"><i style={{ width: `${Math.round(inf.pct * 100)}%` }} /></span> {inf.tasks}</> : ""}</td>
                </>}
              </tr>
            ); })}
            {!shown.length && <tr><td colSpan={99} className="muted gg-none">{q ? "Nothing in the grid matches this search." : "No Gaps yet."}</td></tr>}
          </tbody>
        </table>
      </div>
      <dialog ref={dlg} className="gg-dlg" onClose={() => setOpen(null)}>
        {open != null && (
          <form method="dialog" className="req-form two">
            <h3 className="wide" style={{ margin: 0 }}>{rows[open]?.gapCode || `Row ${open + 1}`} · details</h3>
            {longCols.map((c) => (
              <label key={c.k} className={`fld${c.k === "gapType" ? "" : " wide"}`}>{c.label}
                {c.k === "gapType"
                  ? <input readOnly={readOnly} value={rows[open]?.[c.k] ?? ""} list="gg-type" onChange={(e) => set(open, c.k, e.target.value)} />
                  : <textarea readOnly={readOnly} rows={3} value={rows[open]?.[c.k] ?? ""} onChange={(e) => set(open, c.k, e.target.value)} />}
              </label>
            ))}
            <div className="wide"><button className="btn primary">Done</button> {!readOnly && <span className="muted small">Saved with the grid&apos;s Save.</span>}</div>
          </form>
        )}
      </dialog>
      <datalist id="gg-doc">{docs.map((d) => <option key={d.id} value={docName(d)}>{d.ref ? `${d.ref} · ${d.title}` : d.title}</option>)}</datalist>
      <datalist id="gg-frd">{frds.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-owner">{owners.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-type">{types.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-status"><option value="Open" /><option value="In Progress" /><option value="Resolved" /><option value="Closed" /></datalist>
      <datalist id="gg-prio"><option value="High" /><option value="Medium" /><option value="Low" /></datalist>
      <datalist id="gg-ms">{milestones.map((x) => <option key={x} value={x} />)}</datalist>
    </div>
  );
}
