"use client";
// Admin › Users: "Add User" pop-up (top) and the "Add Users" grid (bottom) for many at once.
// Manas (19 Dec) grid rule: full width, blank rows, buttons at top and bottom, fill handle, dropdowns you can type into, auto-save.
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { isBlank, ORANE_ORG, USER_COLS, type UserRow } from "@/lib/userRows";
import { saveUserRows, type RowResult } from "@/server/admin/userGrid";

export type Opt = { value: string; label: string; customer?: boolean };
type Lists = { roles: Opt[]; orgs: Opt[]; programs: { code: string; label: string; org: string }[] };

// ---------------------------------------------------------------- pop-up
export function AddUserButton({ lists, org }: { lists: Lists; org?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn primary" onClick={() => setOpen(true)}>+ Add User</button>
      {open && <AddUserDialog lists={lists} org={org} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddUserDialog({ lists, org: initialOrg, onClose }: { lists: Lists; org?: string; onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = useState<UserRow>({ org: initialOrg || ORANE_ORG });
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const cust = (f.org ?? ORANE_ORG) !== ORANE_ORG;
  const roles = lists.roles.filter((r) => !!r.customer === cust);
  const programs = lists.programs.filter((p) => !cust || p.org === f.org);
  const set = (k: keyof UserRow, v: string) => { setF((x) => ({ ...x, [k]: v })); setErr(null); };

  function submit(again: boolean) {
    start(async () => {
      try {
        const [r] = await saveUserRows([{ i: 0, row: f }]);
        if (!r || r.error) { setErr(r?.error ?? "Fill in the name, email and Org Role."); return; }
        router.refresh();
        if (again) setF({ org: f.org, role: f.role, program: f.program, programRole: f.programRole });
        else onClose();
      } catch (e) { setErr(e instanceof Error ? e.message : "Could not add the user."); }
    });
  }

  return (
    <div className="cg-overlay" role="dialog" aria-modal="true" aria-label="Add user" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="widget cg-panel" style={{ width: "min(600px, 94vw)" }}>
        <header>Add User</header>
        <form className="m6-form" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
          <label>Organization</label>
          <select value={f.org} onChange={(e) => setF((x) => ({ ...x, org: e.target.value, role: "", program: "", programRole: "" }))}>{lists.orgs.map((o) => <option key={o.value} value={o.label}>{o.label}</option>)}</select>
          <label>Full Name *</label><input value={f.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus required />
          <label>Work Email *</label><input type="email" value={f.email ?? ""} onChange={(e) => set("email", e.target.value)} required />
          <label>Org Role *</label>
          <select value={f.role ?? ""} onChange={(e) => set("role", e.target.value)} required><option value="">Pick a role</option>{roles.map((r) => <option key={r.value} value={r.label}>{r.label}</option>)}</select>
          <label>Title</label><input value={f.title ?? ""} onChange={(e) => set("title", e.target.value)} placeholder="Title / Designation" />
          <label>Program</label>
          <select value={f.program ?? ""} onChange={(e) => set("program", e.target.value)}><option value="">None for now</option>{programs.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}</select>
          <label>Program Role</label>
          <select value={f.programRole ?? ""} onChange={(e) => set("programRole", e.target.value)} disabled={!f.program}><option value="">Same as Org Role</option>{roles.map((r) => <option key={r.value} value={r.label}>{r.label}</option>)}</select>
          <span /><p className="muted small" style={{ margin: 0 }}>New users are active at once and sign in with &quot;Send OTP&quot;. A password is optional (Resource Contacts).</p>
        </form>
        {err && <p className="err">{err}</p>}
        <div className="form-row"><span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={busy} onClick={() => submit(true)}>Add and Next</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => submit(false)}>{busy ? "Adding…" : "Add User"}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- grid
type GridRow = UserRow & { _k: number; _state?: "saving" | "saved" | "error"; _err?: string; _dirty?: boolean };
let seq = 0;
const blank = (org?: string): GridRow => ({ _k: ++seq, org: org || "" });
const MIN_ROWS = 10;
const AUTO_SAVE_MS = 1500;
const COMBO: Partial<Record<keyof UserRow, keyof Lists>> = { role: "roles", programRole: "roles", org: "orgs", program: "programs" };

export function AddUsersGrid({ lists, org }: { lists: Lists; org?: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<GridRow[]>(() => Array.from({ length: MIN_ROWS }, () => blank(org)));
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fill, setFill] = useState<{ c: number; from: number; to: number } | null>(null);
  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Always at least 10 rows and one blank row after the last filled one. */
  const pad = (rs: GridRow[]) => {
    let last = -1; rs.forEach((r, i) => { if (!isBlank(r)) last = i; });
    const need = Math.max(MIN_ROWS, last + 2) - rs.length;
    return need > 0 ? [...rs, ...Array.from({ length: need }, () => blank(org))] : rs;
  };

  const save = useCallback(async () => {
    const todo = rowsRef.current.map((r, i) => ({ r, i })).filter(({ r }) => r._dirty && !isBlank(r) && r.name?.trim() && r.email?.trim() && r.role?.trim());
    if (!todo.length) return;
    setSaving(true);
    const sent = new Map(todo.map(({ r }) => [r._k, JSON.stringify(strip(r))]));
    setRows((rs) => rs.map((r) => (sent.has(r._k) ? { ...r, _state: "saving" } : r)));
    try {
      const res: RowResult[] = await saveUserRows(todo.map(({ r }) => ({ i: r._k, row: strip(r) })));
      const byK = new Map(res.map((x) => [x.i, x]));
      // Merge in place by row key; a row edited again while saving stays dirty for the next save.
      setRows((rs) => rs.map((r) => {
        const x = byK.get(r._k);
        if (!x) return sent.has(r._k) ? { ...r, _state: undefined } : r;
        const still = JSON.stringify(strip(r)) !== sent.get(r._k);
        return { ...r, id: x.id ?? r.id, _state: x.error ? "error" : "saved", _err: x.error, _dirty: still || !!x.error };
      }));
      const ok = res.filter((x) => !x.error), made = ok.filter((x) => x.created).length;
      setMsg(`${made ? `Added ${made} user${made === 1 ? "" : "s"}. ` : ""}${ok.length - made ? `Updated ${ok.length - made}. ` : ""}${res.length - ok.length ? `${res.length - ok.length} row${res.length - ok.length === 1 ? "" : "s"} need a fix (in red).` : ""}`.trim() || null);
      if (ok.length) router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not save.");
      setRows((rs) => rs.map((r) => (sent.has(r._k) ? { ...r, _state: "error", _err: "Not saved. Check your connection." } : r)));
    } finally { setSaving(false); }
  }, [router]);

  const schedule = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(save, AUTO_SAVE_MS); }, [save]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function setCell(i: number, k: keyof UserRow, v: string) {
    setRows((rs) => pad(rs.map((r, j) => (j === i ? { ...r, [k]: v, _dirty: true, _state: r._state === "error" ? "error" : undefined } : r))));
    schedule();
  }

  /** Paste a block from Excel: fills right and down from the cell, adding rows as needed. A header row is skipped. */
  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, i: number, c: number) {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    let m = text.replace(/\r/g, "").split("\n").filter((l, n, a) => l !== "" || n < a.length - 1).map((l) => l.split("\t"));
    if (m[0] && USER_COLS.some((col) => m[0].some((h) => h.trim().toLowerCase() === col.label.toLowerCase()))) m = m.slice(1);
    setRows((rs) => {
      const out = [...rs];
      m.forEach((cells, dr) => {
        while (out.length <= i + dr) out.push(blank(org));
        const r = { ...out[i + dr], _dirty: true };
        cells.forEach((v, dc) => { const col = USER_COLS[c + dc]; if (col) (r as UserRow)[col.key] = v.trim(); });
        out[i + dr] = r;
      });
      return pad(out);
    });
    schedule();
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>, i: number, c: number) {
    const go = (r: number, cc: number) => { const el = document.getElementById(`ug-${r}-${cc}`) as HTMLInputElement | null; if (el) { e.preventDefault(); el.focus(); el.select(); } };
    if (e.key === "Enter" || (e.key === "ArrowDown" && !e.altKey)) go(i + (e.shiftKey ? -1 : 1), c);
    else if (e.key === "ArrowUp" && !e.altKey) go(i - 1, c);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && i > 0) { e.preventDefault(); setCell(i, USER_COLS[c].key, rows[i - 1][USER_COLS[c].key] ?? ""); }
  }

  // Fill handle: drag the square at a cell's corner down to copy its value (Excel style).
  useEffect(() => {
    if (!fill) return;
    const up = () => {
      const { c, from, to } = fill; const k = USER_COLS[c].key; const v = rowsRef.current[from]?.[k] ?? "";
      if (to > from) { setRows((rs) => pad(rs.map((r, j) => (j > from && j <= to ? { ...r, [k]: v, _dirty: true } : r)))); schedule(); }
      setFill(null);
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, [fill, schedule]); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingCount = rows.filter((r) => r._dirty && !isBlank(r)).length;
  const toolbar = (
    <div className="form-row ug-bar">
      <button type="button" className="btn primary" disabled={saving || !pendingCount} onClick={() => { if (timer.current) clearTimeout(timer.current); void save(); }}>{saving ? "Saving…" : `Save Now${pendingCount ? ` (${pendingCount})` : ""}`}</button>
      <button type="button" className="btn" onClick={() => setRows((rs) => [...rs, ...Array.from({ length: 10 }, () => blank(org))])}>+ 10 Rows</button>
      <button type="button" className="btn" onClick={() => setRows((rs) => pad(rs.filter((r) => r._state !== "saved" || r._dirty)))}>Clear Saved Rows</button>
      <span className="muted small">{saving ? "Saving…" : pendingCount ? "Unsaved rows save by themselves 1.5 s after you stop typing (needs Name, Email and Org Role)." : "All saved."}</span>
    </div>
  );

  return (
    <section className="widget ug">
      <header>Add Users <span className="muted small" style={{ fontWeight: 400 }}>type or paste from Excel; each finished row is saved by itself</span></header>
      {toolbar}
      {msg && <p className={/fix|Could not/.test(msg) ? "err" : "ok small"}>{msg}</p>}
      {(["roles", "orgs", "programs"] as const).map((l) => (
        <datalist key={l} id={`ug-${l}`}>{(lists[l] as { label: string; value?: string; code?: string }[]).map((o) => <option key={o.label} value={l === "programs" ? o.code : o.label}>{l === "programs" ? o.label : undefined}</option>)}</datalist>
      ))}
      <div className="ug-scroll">
        <table className="cg-table ug-table">
          <thead><tr><th style={{ width: 36 }}>#</th><th style={{ minWidth: 150 }}>Status</th>{USER_COLS.map((c) => <th key={c.key} style={{ minWidth: c.width }}>{c.label}{c.required && <span className="req"> *</span>}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r._k} className={r._state === "error" ? "ug-bad" : ""}>
              <td className="muted small">{i + 1}</td>
              <td className="small">{r._state === "saving" ? <span className="muted">Saving…</span> : r._state === "error" ? <span className="err">{r._err}</span> : r._state === "saved" && !r._dirty ? <span className="loz done">Saved</span> : r._dirty && !isBlank(r) ? <span className="muted">Not saved yet</span> : ""}</td>
              {USER_COLS.map((c, ci) => (
                <td key={c.key} className={`cg-cell${r._dirty && !isBlank(r) ? " dirty" : ""}${fill && fill.c === ci && i > fill.from && i <= fill.to ? " ug-filling" : ""}`}
                  onMouseEnter={() => { if (fill && fill.c === ci && i >= fill.from) setFill({ ...fill, to: i }); }}>
                  <input id={`ug-${i}-${ci}`} aria-label={`Row ${i + 1} ${c.label}`} value={r[c.key] ?? ""} spellCheck={false} autoComplete="off"
                    list={COMBO[c.key] ? `ug-${COMBO[c.key]}` : undefined} type={c.key === "email" ? "email" : "text"}
                    onChange={(e) => setCell(i, c.key, e.target.value)} onPaste={(e) => onPaste(e, i, ci)} onKeyDown={(e) => onKey(e, i, ci)} />
                  {(r[c.key] ?? "") !== "" && <span className="ug-handle" title="Drag down to copy" onMouseDown={(e) => { e.preventDefault(); setFill({ c: ci, from: i, to: i }); }} />}
                </td>
              ))}
            </tr>))}</tbody>
        </table>
      </div>
      {toolbar}
    </section>
  );
}

const strip = (r: GridRow): UserRow => ({ id: r.id, name: r.name, email: r.email, role: r.role, title: r.title, org: r.org, program: r.program, programRole: r.programRole });
