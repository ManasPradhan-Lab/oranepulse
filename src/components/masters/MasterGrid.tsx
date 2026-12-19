"use client";
// Masters grid: edit a dropdown list (or Portfolios / Customers) like a small spreadsheet.
// Type in place, Enter moves down (and adds a row at the end), paste a column from Excel to fill down or add many rows,
// reorder with the arrows, untick Active to retire a value. Nothing is saved until Save Changes.
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parsePaste } from "@/lib/masters";
import { saveList, saveOrgMaster, type MasterSaveResult } from "@/server/masters/actions";
import { saveTagMaster } from "@/server/tags/actions";

export type MasterGridRow = { id: string; label: string; extra?: string; active: boolean; inUse: number; inUseText?: string };
type Row = MasterGridRow & { orig?: string; origExtra?: string; origActive?: boolean; key: string };
type Props = {
  mode: "list" | "portfolio" | "customer" | "tag";
  listKey?: string;
  rows: MasterGridRow[];
  saved: boolean;
  canEdit: boolean;
  locked?: string[];
  labelHeader: string;
  extraHeader?: string;
  extraOptions?: string[];
  inUseHeader: string;
  stray?: { label: string; inUse: number }[];
  upper?: boolean;
};

let seq = 0;
const nextKey = () => `k${++seq}`;

export function MasterGrid(p: Props) {
  const router = useRouter();
  const start = (): Row[] => p.rows.map((r) => ({ ...r, key: nextKey(), orig: r.label, origExtra: r.extra ?? "", origActive: r.active }));
  const [rows, setRows] = useState<Row[]>(start);
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(true);
  const [paste, setPaste] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, startT] = useTransition();
  const [removed, setRemoved] = useState<Row[]>([]);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const isLocked = (r: Row) => !!r.orig && !!p.locked?.includes(r.orig);

  const changed = (r: Row) => !r.orig || r.label !== r.orig || (r.extra ?? "") !== (r.origExtra ?? "") || r.active !== r.origActive;
  const orderChanged = rows.some((r, i) => p.rows[i]?.id !== r.id);
  const dirty = !p.saved || orderChanged || removed.length > 0 || rows.some(changed);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.map((r, i) => ({ r, i })).filter(({ r }) => (showInactive || r.active) && (!s || r.label.toLowerCase().includes(s) || (r.extra ?? "").toLowerCase().includes(s)));
  }, [rows, q, showInactive]);

  function set(key: string, patch: Partial<Row>) {
    setRows((x) => x.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setMsg(null);
  }
  function addRows(labels: { label: string; extra?: string }[]) {
    const have = new Set(rows.map((r) => r.label.toLowerCase()));
    const fresh = labels.filter((l) => l.label && !have.has(l.label.toLowerCase())).map((l) => ({ id: "new", key: nextKey(), label: p.upper ? l.label.toUpperCase() : l.label, extra: l.extra ?? "", active: true, inUse: 0 }));
    setRows((x) => [...x, ...fresh]);
    return labels.length - fresh.length;
  }
  function move(i: number, d: -1 | 1) {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    setRows((x) => { const n = [...x]; [n[i], n[j]] = [n[j], n[i]]; return n; });
  }
  function remove(r: Row) {
    if (isLocked(r)) return;
    setRows((x) => x.filter((y) => y.key !== r.key));
    if (r.orig) setRemoved((x) => [...x, r]);
    // A value on records is never deleted: saving keeps it as inactive. Say so inline rather than with a browser dialog.
    if (r.inUse > 0) setMsg({ ok: true, text: `${r.label} is on ${r.inUse} record${r.inUse === 1 ? "" : "s"}: saving keeps it as inactive, not deleted.` });
  }
  function sortAZ() { setRows((x) => [...x].sort((a, b) => a.label.localeCompare(b.label))); }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>, idx: number) {
    if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const pos = shown.findIndex((s) => s.i === idx);
    const to = shown[pos + (e.key === "ArrowUp" ? -1 : 1)];
    if (to) inputs.current.get(to.r.key)?.focus();
    else if (e.key === "Enter" && p.canEdit && !q) addBlank();
  }
  function addBlank() {
    const r: Row = { id: "new", key: nextKey(), label: "", extra: "", active: true, inUse: 0 };
    setRows((x) => [...x, r]);
    setTimeout(() => inputs.current.get(r.key)?.focus(), 0);
  }
  /** Pasting several lines into a cell fills down from it, adding rows past the end, like Excel. */
  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, idx: number) {
    const text = e.clipboardData.getData("text");
    const lines = text.replace(/\r/g, "").split("\n").filter((l, k, a) => !(k === a.length - 1 && l === ""));
    if (lines.length < 2) return;
    e.preventDefault();
    const cells = lines.map((l) => l.split("\t").map((c) => c.trim()));
    setRows((x) => {
      const n = [...x];
      cells.forEach((c, k) => {
        const at = idx + k;
        const label = p.upper ? c[0].toUpperCase() : c[0];
        if (at < n.length) { if (!isLocked(n[at])) n[at] = { ...n[at], label, ...(p.extraHeader && c[1] !== undefined ? { extra: c[1] } : {}) }; }
        else if (label) n.push({ id: "new", key: nextKey(), label, extra: c[1] ?? "", active: true, inUse: 0 });
      });
      return n;
    });
  }
  function applyPaste() {
    const lines = (paste ?? "").replace(/\r/g, "").split("\n").map((l) => l.split("\t").map((c) => c.replace(/\s+/g, " ").trim())).filter((c) => c[0]);
    const firsts = new Set(parsePaste(lines.map((c) => c[0]).join("\n")).map((x) => x.toLowerCase()));
    const uniq = lines.filter((c) => { const k = c[0].toLowerCase(); if (!firsts.has(k)) return false; firsts.delete(k); return true; });
    const skipped = addRows(uniq.map((c) => ({ label: c[0], extra: c[1] })));
    setPaste(null);
    setMsg({ ok: true, text: `Added ${uniq.length - skipped} row${uniq.length - skipped === 1 ? "" : "s"}${skipped ? `, ${skipped} already in the list` : ""}. Check them, then Save Changes.` });
  }

  function save() {
    setErrors({}); setMsg(null);
    startT(async () => {
      let res: MasterSaveResult;
      try {
        res = p.mode === "list"
          ? await saveList(p.listKey!, rows.map((r) => ({ id: r.id, label: r.label, active: r.active, orig: r.orig })))
          : p.mode === "tag"
          ? await saveTagMaster(rows.map((r) => ({ id: r.id, label: r.label, active: r.active })))
          : await saveOrgMaster(p.mode, rows.map((r) => ({ id: r.id, name: r.label, extra: r.extra ?? "", active: r.active })));
      } catch (e) {
        setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." }); return;
      }
      if (!res.ok) {
        setErrors(Object.fromEntries(res.errors.filter((e) => e.row >= 0).map((e) => [e.row, e.message])));
        const general = res.errors.filter((e) => e.row < 0).map((e) => e.message);
        setMsg({ ok: false, text: general.join(" ") || `Fix the ${res.errors.length} marked row${res.errors.length === 1 ? "" : "s"}, then save again.` });
        return;
      }
      setRemoved([]);
      setMsg({ ok: true, text: `Saved.${res.note ? " " + res.note : ""}` });
      router.refresh();
    });
  }
  function discard() { setRows(start()); setRemoved([]); setErrors({}); setMsg(null); }

  const activeCount = rows.filter((r) => r.active).length;
  return (
    <div className="mg">
      <div className="mg-bar">
        <input className="m6-input" placeholder="Search this list" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" />
        <label className="small"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show Inactive</label>
        <span className="grow" />
        {p.canEdit && <>
          <button type="button" className="btn" onClick={addBlank}>Add Row</button>
          <button type="button" className="btn" onClick={() => setPaste("")}>Paste from Excel</button>
          <button type="button" className="btn" onClick={sortAZ}>Sort A–Z</button>
          <button type="button" className="btn" onClick={discard} disabled={!dirty || busy}>Discard</button>
          <button type="button" className="btn primary" onClick={save} disabled={!dirty || busy}>{busy ? "Saving…" : "Save Changes"}</button>
        </>}
      </div>
      {!p.saved && p.mode === "list" && <p className="small muted">Not saved yet. These are the built-in values plus the values already on your records. Pulse uses them until you save this list.</p>}
      {msg && <p className={msg.ok ? "ok small" : "err small"} role="status">{msg.text}</p>}
      {paste !== null && (
        <div className="mg-paste">
          <label className="small">Paste a column from Excel, or type one value per line.{p.extraHeader ? ` A second column fills ${p.extraHeader}.` : ""}</label>
          <textarea rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} autoFocus aria-label="Values to add" />
          <div className="form-row"><button type="button" className="btn primary" onClick={applyPaste} disabled={!paste.trim()}>Add to List</button><button type="button" className="btn" onClick={() => setPaste(null)}>Cancel</button></div>
        </div>
      )}
      <div className="scroll-x">
        <table className="mg-table">
          <thead><tr><th className="mg-n">#</th><th>{p.labelHeader}</th>{p.extraHeader && <th>{p.extraHeader}</th>}<th className="mg-c">Active</th><th className="mg-c">{p.inUseHeader}</th>{p.canEdit && <th className="mg-act">Order</th>}{p.canEdit && <th className="mg-act" />}</tr></thead>
          <tbody>
            {shown.map(({ r, i }) => {
              const lock = isLocked(r);
              return (
                <tr key={r.key} className={`${changed(r) ? "mg-dirty" : ""} ${r.active ? "" : "mg-off"} ${errors[i] ? "mg-bad" : ""}`}>
                  <td className="mg-n small muted">{i + 1}</td>
                  <td>
                    <input ref={(el) => { if (el) inputs.current.set(r.key, el); else inputs.current.delete(r.key); }} className="mg-cell" value={r.label}
                      readOnly={!p.canEdit || lock} onChange={(e) => set(r.key, { label: e.target.value })} onKeyDown={(e) => onKey(e, i)} onPaste={(e) => onPaste(e, i)}
                      aria-label={`${p.labelHeader} row ${i + 1}`} title={lock ? "Used by Pulse itself: can be reordered but not renamed or removed" : undefined} />
                    {lock && <span className="mg-lock small muted" title="Used by Pulse itself">🔒</span>}
                    {r.orig && r.label !== r.orig && <div className="small muted">was {r.orig}{r.inUse ? `: renames it on ${r.inUse} record${r.inUse === 1 ? "" : "s"}` : ""}</div>}
                    {errors[i] && <div className="err small">{errors[i]}</div>}
                  </td>
                  {p.extraHeader && <td>{p.extraOptions
                    ? <select className="mg-cell" value={r.extra ?? ""} disabled={!p.canEdit} onChange={(e) => set(r.key, { extra: e.target.value })} aria-label={`${p.extraHeader} row ${i + 1}`}>
                        <option value="">–</option>{[...new Set([...p.extraOptions, ...(r.extra ? [r.extra] : [])])].map((o) => <option key={o}>{o}</option>)}</select>
                    : <input className="mg-cell" value={r.extra ?? ""} readOnly={!p.canEdit} onChange={(e) => set(r.key, { extra: e.target.value })} aria-label={`${p.extraHeader} row ${i + 1}`} />}</td>}
                  <td className="mg-c"><input type="checkbox" checked={r.active} disabled={!p.canEdit || lock} onChange={(e) => set(r.key, { active: e.target.checked })} aria-label={`Active row ${i + 1}`} /></td>
                  <td className="mg-c small" title={r.inUseText}>{r.inUse || "–"}</td>
                  {p.canEdit && <td className="mg-act"><button type="button" className="btn sm" onClick={() => move(i, -1)} disabled={i === 0 || !!q} aria-label={`Move row ${i + 1} up`}>↑</button><button type="button" className="btn sm" onClick={() => move(i, 1)} disabled={i === rows.length - 1 || !!q} aria-label={`Move row ${i + 1} down`}>↓</button></td>}
                  {p.canEdit && <td className="mg-act"><button type="button" className="btn sm" onClick={() => remove(r)} disabled={lock} title={r.inUse ? "On records: will be kept as inactive" : "Remove"} aria-label={`Remove row ${i + 1}`}>✕</button></td>}
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={7} className="small muted">{rows.length ? "Nothing matches." : "No values yet. Add Row or Paste from Excel."}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="small muted">{rows.length} values, {activeCount} active.{dirty && p.canEdit ? " Unsaved changes." : ""}{p.canEdit ? " Tip: Enter moves down and adds a row at the end; pasting several lines into a cell fills down." : ""}</p>
      {!!p.stray?.length && (
        <section className="mg-stray">
          <b className="small">On records but not in this list</b>
          <p className="small muted">These values were typed or imported before. Add them to the list, or rename a list value to match.</p>
          <div className="form-row">{p.stray.map((s) => <button key={s.label} type="button" className="btn sm" disabled={!p.canEdit} onClick={() => { setRows((x) => [...x, { id: "new", key: nextKey(), label: s.label, orig: s.label, origActive: false, active: true, inUse: s.inUse }]); }}>+ {s.label} ({s.inUse})</button>)}</div>
        </section>
      )}
    </div>
  );
}
