"use client";
// The program's master task sheet (Manas 18 Dec): Excel-like keys, paste from Excel, fill down, add rows, indent,
// header sort, module/stream views and saved views. Edits stay local until Save (Ctrl/Cmd+S) and go in one batch.
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  cellText, COLS, customCols, viewRows, DATE_COLS, MAX_DEPTH, normalize, parseCell, parseTsv, rowErrors, STATUS_LABEL, toTsv,
  type ColKey, type GridRow, type GridStatus, type Patch,
} from "@/lib/grid";
import { expectedPct } from "@/lib/progress";
import { isoDate } from "@/lib/dates";
import { splitOwners } from "@/lib/assignees";
import { RelationDialog, type Mode, type Place } from "@/components/tasks/Relations";
import { deleteView, saveGrid, saveView, setDefaultView, type SavePayload, type ViewConfig } from "@/server/grid/actions";

type Stream = { id: string; name: string; modules: { id: string; code: string; name: string }[] };
type Milestone = { id: string; code: string; name: string; due: string | null; streamId: string | null };
type View = { id: string; name: string; shared: boolean; mine: boolean; config: ViewConfig };
type Props = {
  code: string; rows: GridRow[]; streams: Stream[]; milestones: Milestone[]; people: string[];
  views: View[]; defaultViewId: string | null; initial: ViewConfig; userName: string; userId: string;
  canStructure: boolean; canEditAll: boolean; canPublish: boolean; asOf: string; autoDefault: boolean;
  customFields: { slot: number; label: string; type: string }[];
};
type Pos = { r: number; c: number };

const ROW_H = 30;
const OVERSCAN = 12;
let tempSeq = 0;

export function TaskGrid(p: Props) {
  const router = useRouter();
  const [rows, setRows] = useState<GridRow[]>(p.rows);
  const [dirty, setDirty] = useState<Map<string, Set<ColKey>>>(new Map());
  const [created, setCreated] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<Set<string>>(new Set());
  const [deleted, setDeleted] = useState<GridRow[]>([]);
  const [reordered, setReordered] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [cfg, setCfg] = useState<ViewConfig>(p.initial);
  const [viewId, setViewId] = useState<string | null>(p.defaultViewId);
  const [sel, setSel] = useState<Pos>({ r: 0, c: 1 });
  const [anchor, setAnchor] = useState<Pos | null>(null);
  const [edit, setEdit] = useState<{ pos: Pos; text: string } | null>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);
  const [saving, startSave] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  // Right-click menu (Manas, 18 Dec): Open Task, Add Dependency, Link to Another Place.
  const [menu, setMenu] = useState<{ x: number; y: number; row: GridRow } | null>(null);
  const [rel, setRel] = useState<{ mode: Mode; row: GridRow } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // Server data replaced after a save (router.refresh) -> take it when nothing is pending
  const pending = dirty.size + created.size + moved.size + deleted.length + reordered.size;
  const [srcRows, setSrcRows] = useState(p.rows);
  if (p.rows !== srcRows && !pending) { setSrcRows(p.rows); setRows(p.rows); } // adjust state during render (React docs pattern)

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending) { e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el); setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const allCols = useMemo(() => [...COLS, ...customCols(p.customFields)], [p.customFields]);
  const cols = useMemo(() => allCols.filter((c) => !cfg.hidden?.includes(c.key)), [allCols, cfg.hidden]);
  const moduleOf = useMemo(() => new Map(p.streams.flatMap((s) => s.modules.map((m) => [m.id, { ...m, streamId: s.id }]))), [p.streams]);
  const sorted = !!cfg.sort;

  // ---- the view: filter + optional sort (structure edits are off while sorted)
  const view = useMemo(() => viewRows(rows, cfg, p.asOf, p.userName), [rows, cfg, p.asOf, p.userName]);

  const canEditRow = useCallback((r: GridRow) => p.canEditAll || created.has(r.id) || mine(r.owner, p.userName), [p.canEditAll, p.userName, created]);
  const editable = (r: GridRow, k: ColKey) => {
    const col = allCols.find((c) => c.key === k);
    if (!col || !col.edit || !canEditRow(r)) return false;
    return r.kind === "TASK" || !!col.sectionEdit;
  };

  // ---- mutations
  const markDirty = (id: string, keys: ColKey[]) => setDirty((d) => { const n = new Map(d); const s = new Set(n.get(id)); keys.forEach((k) => s.add(k)); n.set(id, s); return n; });

  const applyPatches = useCallback((patches: { id: string; patch: Patch }[]) => {
    if (!patches.length) return;
    const today = isoDate(new Date());
    setRows((rs) => {
      const byId = new Map(patches.map((x) => [x.id, x.patch]));
      return rs.map((r) => {
        const raw = byId.get(r.id); if (!raw) return r;
        const patch = r.kind === "TASK" ? normalize(r, raw, today) : { title: raw.title ?? r.title };
        markDirty(r.id, Object.keys(patch) as ColKey[]);
        return { ...r, ...patch };
      });
    });
  }, []);

  const commitText = (pos: Pos, text: string): boolean => {
    const r = view[pos.r]; const col = cols[pos.c];
    if (!r || !col || !editable(r, col.key)) return true;
    const res = parseCell(col.key, text, undefined, col.type);
    if ("error" in res) { setMsg({ text: res.error, bad: true }); return false; }
    if (cellText(r, col.key) === text.trim() && col.key !== "title") return true;
    applyPatches([{ id: r.id, patch: res.patch }]);
    setMsg(null);
    return true;
  };

  const range = () => {
    const a = anchor ?? sel;
    return { r0: Math.min(a.r, sel.r), r1: Math.max(a.r, sel.r), c0: Math.min(a.c, sel.c), c1: Math.max(a.c, sel.c) };
  };

  const clearSel = () => {
    const { r0, r1, c0, c1 } = range(); const patches: { id: string; patch: Patch }[] = []; let skipped = 0;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const row = view[r], col = cols[c]; if (!row || !col) continue;
      if (!editable(row, col.key) || col.key === "title") { skipped++; continue; }
      const res = parseCell(col.key, "", undefined, col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
    }
    applyPatches(merge(patches));
    if (skipped) setMsg({ text: `${skipped} cell(s) could not be cleared (read-only or task names).` });
  };

  const paste = (text: string) => {
    const grid = parseTsv(text); const patches: { id: string; patch: Patch }[] = []; const bad: string[] = [];
    const { r0, r1, c0, c1 } = range();
    // one value pasted into a range fills the range (Excel behaviour)
    const fill = grid.length === 1 && grid[0].length === 1 && (r1 > r0 || c1 > c0);
    const rowsN = fill ? r1 - r0 + 1 : grid.length, colsN = fill ? c1 - c0 + 1 : Math.max(...grid.map((g) => g.length));
    for (let i = 0; i < rowsN; i++) for (let j = 0; j < colsN; j++) {
      const row = view[r0 + i], col = cols[c0 + j]; const val = fill ? grid[0][0] : grid[i]?.[j];
      if (!row || !col || val === undefined) continue;
      if (!editable(row, col.key)) { bad.push(`${row.ref ?? "row"} ${col.label}: read-only`); continue; }
      const res = parseCell(col.key, val, undefined, col.type);
      if ("error" in res) bad.push(`${row.ref ?? "row"} ${col.label}: ${res.error}`); else patches.push({ id: row.id, patch: res.patch });
    }
    applyPatches(merge(patches));
    setAnchor({ r: r0, c: c0 }); setSel({ r: Math.min(view.length - 1, r0 + rowsN - 1), c: Math.min(cols.length - 1, c0 + colsN - 1) });
    setMsg(bad.length ? { text: `Pasted ${patches.length} cell(s); ${bad.length} skipped. ${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "…" : ""}`, bad: true } : { text: `Pasted ${patches.length} cell(s). Save to keep them.` });
  };

  const fillDown = () => {
    const { r0, r1, c0, c1 } = range(); if (r1 === r0) return;
    const patches: { id: string; patch: Patch }[] = [];
    for (let c = c0; c <= c1; c++) {
      const src = view[r0], col = cols[c]; const text = cellText(src, col.key);
      for (let r = r0 + 1; r <= r1; r++) {
        const row = view[r]; if (!editable(row, col.key)) continue;
        const res = parseCell(col.key, text, undefined, col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
      }
    }
    applyPatches(merge(patches));
  };

  // Excel-style fill handle (Manas 19 Dec): drag the small square at the bottom-right of the selection up or down to
  // copy the selected cells into the rows dragged over; double-click it to fill down to the last row of the sheet.
  const fillRows = (src: number, from: number, to: number, c0: number, c1: number) => {
    const patches: { id: string; patch: Patch }[] = [];
    for (let c = c0; c <= c1; c++) {
      const col = cols[c]; const text = cellText(view[src], col.key);
      for (let r = from; r <= to; r++) {
        const row = view[r]; if (!row || r === src || !editable(row, col.key) || col.key === "title") continue;
        const res = parseCell(col.key, text, undefined, col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
      }
    }
    applyPatches(merge(patches));
    if (patches.length) setMsg({ text: `Filled ${patches.length} cell(s). Save to keep them.` });
  };
  const startFill = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const { r0, r1, c0, c1 } = range();
    const rowAt = (ev: MouseEvent) => { const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[role=row][aria-rowindex]"); return el ? Number(el.getAttribute("aria-rowindex")) - 1 : null; };
    let to = r1;
    const move = (ev: MouseEvent) => {
      const r = rowAt(ev); if (r == null) return; to = r;
      setAnchor({ r: Math.min(r0, r), c: c0 }); setSel({ r: Math.max(r1, r), c: c1 });
    };
    const up = () => {
      document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
      if (to > r1) fillRows(r1, r1 + 1, to, c0, c1); else if (to < r0) fillRows(r0, to, r0 - 1, c0, c1);
    };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  };
  const fillToEnd = () => { const { r1, c0, c1 } = range(); fillRows(r1, r1 + 1, view.length - 1, c0, c1); setSel({ r: view.length - 1, c: c1 }); };

  const copy = () => {
    const { r0, r1, c0, c1 } = range(); const out: string[][] = [];
    for (let r = r0; r <= r1; r++) { const row = view[r]; if (!row) continue; out.push(cols.slice(c0, c1 + 1).map((c) => cellText(row, c.key))); }
    return toTsv(out);
  };

  // ---- structure: add row, indent/outdent, delete
  const structureBlocked = () => {
    if (!p.canStructure) { setMsg({ text: "Only plan editors can add, move or delete rows.", bad: true }); return true; }
    if (sorted) { setMsg({ text: "Clear the sort first: rows can be added or moved only in plan order.", bad: true }); return true; }
    return false;
  };

  const addRow = (section = false) => {
    if (structureBlocked()) return;
    const cur = view[sel.r];
    const moduleId = cur?.moduleId ?? cfg.moduleId ?? p.streams[0]?.modules[0]?.id;
    if (!moduleId) return;
    const m = moduleOf.get(moduleId)!;
    // a new task goes under the current row's parent (same level); it inherits owner, milestone and dates (Manas: subtasks inherit)
    // section rows do not count as a level: tasks under a section start at depth 0 (as imported)
    const parent = cur?.kind === "SECTION" ? cur : cur?.parentId ? rows.find((r) => r.id === cur.parentId) ?? null : null;
    const depth = section || !cur ? 0 : cur.kind === "SECTION" ? 0 : cur.depth;
    const id = `new-${++tempSeq}`;
    const nr: GridRow = {
      id, ref: null, kind: section ? "SECTION" : "TASK", parentId: section ? null : parent?.id ?? null, depth,
      streamId: m.streamId, moduleId, moduleCode: m.code, title: section ? "New Section" : "",
      owner: section ? null : (cur?.kind === "TASK" ? cur.owner : parent?.owner) ?? null, ownerId: null,
      milestone: section ? null : cur?.milestone ?? null, plannedStart: section ? null : cur?.plannedStart ?? null, plannedEnd: section ? null : cur?.plannedEnd ?? null,
      actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", gaps: "", sortOrder: 0,
    };
    setRows((rs) => {
      // insert after the current row and its subtree
      const at = cur ? rs.indexOf(cur) : rs.length - 1;
      let end = at;
      if (cur) { const d = cur.depth; while (end + 1 < rs.length && rs[end + 1].moduleId === cur.moduleId && rs[end + 1].depth > d && cur.kind === "TASK") end++; }
      const n = [...rs]; n.splice(end + 1, 0, nr); return n;
    });
    setCreated((s) => new Set(s).add(id));
    setReordered((s) => new Set(s).add(moduleId));
    setSel({ r: Math.min(sel.r + 1, view.length), c: cols.findIndex((c) => c.key === "title") });
    setAnchor(null);
    setTimeout(() => setEdit({ pos: { r: sel.r + 1, c: cols.findIndex((c) => c.key === "title") }, text: nr.title }), 0);
  };

  const indent = (dir: 1 | -1) => {
    if (structureBlocked()) return;
    const r = view[sel.r]; if (!r || r.kind === "SECTION") return;
    const idx = rows.indexOf(r);
    if (dir === 1) {
      // new parent = nearest row above in the same module at the same depth
      let i = idx - 1; while (i >= 0 && rows[i].moduleId === r.moduleId && rows[i].kind === "TASK" && rows[i].depth > r.depth) i--;
      const parent = rows[i];
      if (!parent || parent.kind !== "TASK" || parent.moduleId !== r.moduleId || parent.depth !== r.depth || r.depth >= MAX_DEPTH) { setMsg({ text: r.depth >= MAX_DEPTH ? "Tasks nest at most three levels." : "There is no task above at the same level to indent under.", bad: true }); return; }
      setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, parentId: parent.id, depth: x.depth + 1 } : x)));
    } else {
      const parent = rows.find((x) => x.id === r.parentId);
      if (!parent || parent.kind === "SECTION") { setMsg({ text: "This row is already at the top level of its section.", bad: true }); return; }
      setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, parentId: parent.parentId, depth: Math.max(0, x.depth - 1) } : x)));
    }
    setMoved((s) => new Set(s).add(r.id));
  };

  const deleteRows = () => {
    if (structureBlocked()) return;
    const { r0, r1 } = range(); const sel_ = view.slice(r0, r1 + 1);
    if (!sel_.length) return;
    if (!window.confirm(`Delete ${sel_.length} row(s)? ${sel_.slice(0, 3).map((r) => r.ref ?? r.title).join(", ")}${sel_.length > 3 ? "…" : ""}\nSubtasks move up a level. This is saved when you press Save.`)) return;
    const ids = new Set(sel_.map((r) => r.id));
    setRows((rs) => rs.filter((r) => !ids.has(r.id)).map((r) => (r.parentId && ids.has(r.parentId) ? { ...r, parentId: rs.find((x) => x.id === r.parentId)?.parentId ?? null, depth: Math.max(0, r.depth - 1) } : r)));
    setDeleted((d) => [...d, ...sel_.filter((r) => !created.has(r.id))]);
    setCreated((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; });
    setAnchor(null);
  };

  // ---- save
  const save = () => {
    if (!pending) return;
    const rowErr: Record<string, string> = {};
    for (const r of rows) if (dirty.has(r.id) || created.has(r.id)) { const e = rowErrors(r); if (e.length) rowErr[r.id] = e.join(" "); if (r.kind === "TASK" && !r.title.trim()) rowErr[r.id] = "Task name is empty."; }
    if (Object.keys(rowErr).length) { setErrors(rowErr); setMsg({ text: `${Object.keys(rowErr).length} row(s) need fixing before saving (marked red).`, bad: true }); return; }
    const pick = (r: GridRow, keys: Iterable<ColKey>) => { const o: Record<string, unknown> = {}; for (const k of keys) if (k in r && k !== "module" && k !== "ref" && k !== "gaps") o[k] = r[k as keyof GridRow]; return o as Patch; };
    const payload: SavePayload = {
      program: p.code,
      updates: [...dirty].filter(([id]) => !created.has(id) && rows.some((r) => r.id === id)).map(([id, keys]) => ({ id, patch: pick(rows.find((r) => r.id === id)!, keys) })),
      creates: rows.filter((r) => created.has(r.id)).map((r) => ({ tempId: r.id, moduleId: r.moduleId, parentId: r.parentId, kind: r.kind, depth: r.depth, patch: pick(r, ["title", "owner", "milestone", "plannedStart", "plannedEnd", "actualStart", "actualEnd", "pct", "status", ...p.customFields.map((f) => `cf${f.slot}` as ColKey)]) })),
      moves: rows.filter((r) => moved.has(r.id) && !created.has(r.id)).map((r) => ({ id: r.id, parentId: r.parentId, depth: r.depth })),
      order: Object.fromEntries([...reordered].map((m) => [m, rows.filter((r) => r.moduleId === m).map((r) => r.id)])),
      deletes: deleted.map((r) => r.id),
    };
    startSave(async () => {
      const res = await saveGrid(payload);
      if (!res.ok) { setErrors(res.rowErrors ?? {}); setMsg({ text: res.error, bad: true }); return; }
      setDirty(new Map()); setCreated(new Set()); setMoved(new Set()); setDeleted([]); setReordered(new Set()); setErrors({});
      setMsg({ text: `Saved. ${res.saved} change(s) written to the Project Log.` });
      router.refresh();
    });
  };

  const discard = () => {
    if (pending && !window.confirm("Discard all unsaved changes?")) return;
    setRows(p.rows); setDirty(new Map()); setCreated(new Set()); setMoved(new Set()); setDeleted([]); setReordered(new Set()); setErrors({}); setMsg(null);
  };

  // ---- keyboard
  const move = (dr: number, dc: number, extend: boolean) => {
    const n = { r: clamp(sel.r + dr, 0, view.length - 1), c: clamp(sel.c + dc, 0, cols.length - 1) };
    if (extend) setAnchor((a) => a ?? sel); else setAnchor(null);
    setSel(n); ensureVisible(n.r);
  };
  const ensureVisible = (r: number) => {
    const el = box.current; if (!el) return;
    const top = r * ROW_H, head = ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H + head > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H + head - el.clientHeight;
  };
  const startEdit = (text?: string) => {
    const r = view[sel.r], c = cols[sel.c]; if (!r || !c) return;
    if (!editable(r, c.key)) { setMsg({ text: canEditRow(r) ? `${c.label} cannot be edited here.` : "You can edit only your own tasks.", bad: true }); return; }
    setEdit({ pos: sel, text: text ?? cellText(r, c.key) });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (edit) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); fillDown(); return; }
    if (mod && e.key === "Enter") { e.preventDefault(); addRow(); return; }
    if (e.altKey && e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); indent(e.key === "ArrowRight" ? 1 : -1); return; }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault(); const r = view[sel.r]; if (!r) return;
      const b = box.current!.getBoundingClientRect();
      setMenu({ x: b.left + 120, y: b.top + 40 + (sel.r + 1) * ROW_H - box.current!.scrollTop, row: r }); return;
    }
    if (mod) return; // let copy/paste events through
    switch (e.key) {
      case "ArrowUp": e.preventDefault(); move(-1, 0, e.shiftKey); return;
      case "ArrowDown": e.preventDefault(); move(1, 0, e.shiftKey); return;
      case "ArrowLeft": e.preventDefault(); move(0, -1, e.shiftKey); return;
      case "ArrowRight": e.preventDefault(); move(0, 1, e.shiftKey); return;
      case "Tab": e.preventDefault(); move(0, e.shiftKey ? -1 : 1, false); return;
      case "PageDown": e.preventDefault(); move(Math.floor(height / ROW_H), 0, e.shiftKey); return;
      case "PageUp": e.preventDefault(); move(-Math.floor(height / ROW_H), 0, e.shiftKey); return;
      case "Home": e.preventDefault(); move(0, -sel.c, e.shiftKey); return;
      case "End": e.preventDefault(); move(0, cols.length, e.shiftKey); return;
      case "Enter":
        e.preventDefault();
        if (e.shiftKey) { const r = view[sel.r]; if (r && !created.has(r.id)) router.push(`/tasks/${encodeURIComponent(r.id)}`); }
        else startEdit();
        return;
      case "F2": e.preventDefault(); startEdit(); return;
      case "Delete": case "Backspace":
        e.preventDefault();
        if (e.shiftKey) deleteRows(); else clearSel();
        return;
      case "Escape": setAnchor(null); return;
    }
    if (e.key.length === 1 && !e.altKey) { e.preventDefault(); startEdit(e.key); }
  };

  const onEditKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!edit) return;
    if (e.key === "Escape") { e.preventDefault(); setEdit(null); box.current?.focus(); return; }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (!commitText(edit.pos, edit.text)) return;
      setEdit(null); box.current?.focus();
      if (e.key === "Enter") move(e.shiftKey ? -1 : 1, 0, false); else move(0, e.shiftKey ? -1 : 1, false);
    }
  };

  useEffect(() => { if (edit) { input.current?.focus(); const l = input.current?.value.length ?? 0; input.current?.setSelectionRange(l, l); } }, [edit]);

  // clipboard: events fire on the focused grid
  useEffect(() => {
    const el = box.current; if (!el) return;
    const onCopy = (e: ClipboardEvent) => { if (edit) return; e.preventDefault(); e.clipboardData?.setData("text/plain", copy()); setMsg({ text: "Copied." }); };
    const onCut = (e: ClipboardEvent) => { if (edit) return; e.preventDefault(); e.clipboardData?.setData("text/plain", copy()); clearSel(); };
    const onPaste = (e: ClipboardEvent) => { if (edit) return; e.preventDefault(); paste(e.clipboardData?.getData("text/plain") ?? ""); };
    el.addEventListener("copy", onCopy); el.addEventListener("cut", onCut); el.addEventListener("paste", onPaste);
    return () => { el.removeEventListener("copy", onCopy); el.removeEventListener("cut", onCut); el.removeEventListener("paste", onPaste); };
  });

  // ---- views
  const applyView = (id: string | null) => {
    setViewId(id);
    const v = p.views.find((x) => x.id === id);
    setCfg(v ? v.config : {}); setSel({ r: 0, c: 1 }); setAnchor(null);
  };
  const doSaveView = async (asNew: boolean) => {
    const cur = p.views.find((v) => v.id === viewId);
    const name = window.prompt("View name", asNew || !cur ? defaultViewName(cfg, p.streams) : cur.name); if (!name) return;
    const shared = p.canPublish ? window.confirm("Share this view with everyone in the program? (Cancel = only you)") : false;
    const res = await saveView(p.code, name, shared, cfg, asNew ? undefined : cur?.mine || p.canPublish ? cur?.id : undefined);
    if (!res.ok) { setMsg({ text: res.error, bad: true }); return; }
    setViewId(res.id); setMsg({ text: `View "${name}" saved.` }); router.refresh();
  };

  // ---- right-click menu and the relation dialog
  function openMenu(e: React.MouseEvent, ri: number, r: GridRow) {
    e.preventDefault();
    if (sel.r !== ri) setSel((s) => ({ r: ri, c: s.c }));
    setMenu({ x: e.clientX, y: e.clientY, row: r });
  }
  function placesFor(r: GridRow): Place[] {
    const linked = new Set(r.linkedTo ?? []);
    const mods = p.streams.flatMap((s) => s.modules).filter((m) => m.id !== r.moduleId && !linked.has(m.id)).map((m) => ({ type: "MODULE" as const, id: m.id, label: `${m.code} · ${m.name}` }));
    const ms = p.milestones.filter((m) => m.code !== r.milestone && (!m.streamId || m.streamId === r.streamId)).map((m) => ({ type: "MILESTONE" as const, id: m.id, label: `${m.code} · ${m.name}` }));
    return [...mods, ...ms];
  }
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    // Close on a click elsewhere or the wheel (not on "scroll": selecting the row may scroll it into view).
    window.addEventListener("mousedown", close);
    window.addEventListener("wheel", close, { passive: true });
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("wheel", close); };
  }, [menu]);

  // ---- milestone strip for the current scope
  const strip = useMemo(() => {
    const asOf = new Date(p.asOf + "T00:00:00Z");
    const scope = rows.filter((r) => r.kind === "TASK" && (!cfg.streamId || r.streamId === cfg.streamId) && (!cfg.moduleId || r.moduleId === cfg.moduleId));
    const msOf = (r: GridRow) => p.milestones.find((m) => m.code === r.milestone && (m.streamId === r.streamId || !m.streamId));
    const by = new Map<string, GridRow[]>();
    for (const r of scope) { const m = msOf(r); if (m) (by.get(m.id) ?? by.set(m.id, []).get(m.id)!).push(r); }
    return p.milestones.filter((m) => by.has(m.id)).map((m) => {
      const ts = by.get(m.id)!;
      let w = 0, act = 0, exp = 0, done = 0;
      for (const t of ts) {
        const ps = t.plannedStart ? new Date(t.plannedStart) : null, pe = t.plannedEnd ? new Date(t.plannedEnd) : null;
        const dur = ps && pe ? Math.max(1, (+pe - +ps) / 864e5) : 1;
        w += dur; act += dur * t.pct; exp += dur * expectedPct({ kind: "TASK", plannedStart: ps, plannedEnd: pe, pctComplete: t.pct }, asOf); if (t.pct >= 1) done++;
      }
      return { m, actual: w ? act / w : 0, expected: w ? exp / w : 0, done, count: ts.length };
    });
  }, [rows, cfg.streamId, cfg.moduleId, p.milestones, p.asOf]);

  // ---- render
  const total = view.length;
  const first = Math.max(0, Math.floor(scroll / ROW_H) - OVERSCAN);
  const last = Math.min(total, Math.ceil((scroll + height) / ROW_H) + OVERSCAN);
  const { r0, r1, c0, c1 } = range();
  const widths = cols.map((c) => c.width);
  const tmpl = `36px ${widths.map((w) => `${w}px`).join(" ")}`;
  const modules = cfg.streamId ? p.streams.find((s) => s.id === cfg.streamId)?.modules ?? [] : p.streams.flatMap((s) => s.modules);
  const sortBy = (k: ColKey) => {
    if (pending && !cfg.sort) setMsg({ text: "Sorted view: adding, indenting and deleting rows is off until the sort is cleared." });
    setCfg((c) => ({ ...c, sort: c.sort?.col !== k ? { col: k, dir: "asc" } : c.sort.dir === "asc" ? { col: k, dir: "desc" } : null }));
  };

  return (
    <div className="tg">
      <div className="tg-views" role="tablist" aria-label="Views">
        <button role="tab" aria-selected={!viewId} className={!viewId ? "on" : ""} onClick={() => applyView(null)}>All Tasks</button>
        {p.views.map((v) => (
          <button role="tab" key={v.id} aria-selected={viewId === v.id} className={viewId === v.id ? "on" : ""} onClick={() => applyView(v.id)} title={v.shared ? "Shared with the program" : "Only you"}>
            {v.name}{v.shared ? "" : " 🔒"}{p.defaultViewId === v.id ? " ★" : ""}
          </button>
        ))}
        <span className="grow" />
        <button className="btn sm" onClick={() => doSaveView(true)}>Save as View</button>
        {viewId && <button className="btn sm" onClick={() => doSaveView(false)}>Update View</button>}
        <button className="btn sm" onClick={async () => { await setDefaultView(p.code, viewId); setMsg({ text: viewId ? "Default view set." : "Default is All Tasks." }); router.refresh(); }}>Make Default</button>
        {viewId && (p.views.find((v) => v.id === viewId)?.mine || p.canPublish) && (
          <button className="btn sm danger" onClick={async () => { if (window.confirm("Delete this view? Tasks are not affected.")) { await deleteView(p.code, viewId); applyView(null); router.refresh(); } }}>Delete View</button>
        )}
      </div>

      {strip.length > 0 && (
        <div className="tg-ms">
          {strip.map(({ m, actual, expected, done, count }) => (
            <div key={m.id} className="tg-ms-row" title={`${m.name} · ${done}/${count} done · actual ${Math.round(actual * 100)}% vs expected ${Math.round(expected * 100)}%`}>
              <b>{m.code}</b><span className="tg-ms-name">{m.name}</span>
              <span className="bar"><i style={{ width: `${Math.min(100, actual * 100)}%` }} /><em style={{ left: `${Math.min(100, expected * 100)}%` }} /></span>
              <span className="small">{Math.round(actual * 100)}% · {done}/{count}{m.due ? ` · due ${m.due.slice(8, 10)}/${m.due.slice(5, 7)}` : ""}</span>
              <span className={`ball ${actual - expected >= -0.05 ? "G" : actual - expected >= -0.15 ? "A" : "R"}`} />
            </div>
          ))}
        </div>
      )}

      <div className="tg-bar">
        <select value={cfg.streamId ?? ""} onChange={(e) => setCfg((c) => ({ ...c, streamId: e.target.value || undefined, moduleId: undefined }))} aria-label="Stream">
          <option value="">All Streams</option>{p.streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={cfg.moduleId ?? ""} onChange={(e) => setCfg((c) => ({ ...c, moduleId: e.target.value || undefined }))} aria-label="Module">
          <option value="">All Modules</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
        </select>
        <select value={cfg.status ?? ""} onChange={(e) => setCfg((c) => ({ ...c, status: e.target.value || undefined }))} aria-label="Status">
          <option value="">Any Status</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="LATE">Late</option>
        </select>
        <select value={cfg.owner ?? ""} onChange={(e) => setCfg((c) => ({ ...c, owner: e.target.value || undefined }))} aria-label="Owner">
          <option value="">Any Owner</option><option value="__me">My Tasks</option>{p.people.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <input data-screen-search className="search-inline" placeholder="Filter rows (press /)" value={cfg.q ?? ""} onChange={(e) => setCfg((c) => ({ ...c, q: e.target.value || undefined }))} aria-label="Filter rows" />
        {cfg.sort && <button className="btn sm" onClick={() => setCfg((c) => ({ ...c, sort: null }))}>Clear Sort</button>}
        <details className="pop-wrap tg-colmenu">
          <summary className="btn sm">Columns</summary>
          <div className="pop" role="group" aria-label="Show columns">
            {allCols.filter((c) => c.key !== "title").map((c) => (
              <label key={c.key} className="pop-row"><input type="checkbox" checked={!cfg.hidden?.includes(c.key)}
                onChange={(e) => setCfg((x) => ({ ...x, hidden: e.target.checked ? (x.hidden ?? []).filter((k) => k !== c.key) : [...(x.hidden ?? []), c.key] }))} /> {c.label}</label>
            ))}
            {!p.customFields.length && <p className="small muted">No custom fields yet. Add them in Program Settings › Custom Fields.</p>}
          </div>
        </details>
        <span className="grow" />
        <span className="small muted">{total.toLocaleString()} rows</span>
        <a className="btn sm" href={`/api/grid/export?program=${encodeURIComponent(p.code)}&cfg=${encodeURIComponent(JSON.stringify(cfg))}`}
          title={pending ? "Exports the saved data. Save first to include your edits." : "Download the rows in this view as an Excel file"}>Export to Excel</a>
        {p.canStructure && <><button className="btn sm" onClick={() => addRow()} title="Ctrl/Cmd+Enter">+ Row</button><button className="btn sm" onClick={() => addRow(true)}>+ Section</button>
          <button className="btn sm" onClick={() => indent(-1)} title="Alt+Shift+←">⇤</button><button className="btn sm" onClick={() => indent(1)} title="Alt+Shift+→">⇥</button></>}
        <button className="btn sm" onClick={discard} disabled={!pending || saving}>Discard</button>
        <button className="btn primary sm" onClick={save} disabled={!pending || saving} title="Ctrl/Cmd+S">{saving ? "Saving…" : `Save${pending ? ` (${pending})` : ""}`}</button>
      </div>
      {msg && <div className={`tg-msg ${msg.bad ? "bad" : ""}`} role="status">{msg.text}</div>}

      <div className="tg-box" ref={box} tabIndex={0} onKeyDown={onKey} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        role="grid" aria-rowcount={total} aria-colcount={cols.length} aria-label="Task sheet">
        <div className="tg-head" style={{ gridTemplateColumns: tmpl }} role="row">
          <div className="tg-num" />
          {cols.map((c) => (
            <button key={c.key} role="columnheader" className="tg-th" onClick={() => sortBy(c.key)} aria-sort={cfg.sort?.col === c.key ? (cfg.sort.dir === "asc" ? "ascending" : "descending") : "none"}>
              {c.label}{cfg.sort?.col === c.key ? (cfg.sort.dir === "asc" ? " ▲" : " ▼") : ""}
            </button>
          ))}
        </div>
        <div style={{ height: total * ROW_H, position: "relative" }}>
          {view.slice(first, last).map((r, i) => {
            const ri = first + i; const dk = dirty.get(r.id); const isNew = created.has(r.id);
            return (
              <div key={r.id} role="row" aria-rowindex={ri + 1} className={`tg-row ${r.kind === "SECTION" ? "sec" : ""} ${errors[r.id] ? "err" : ""} ${isNew ? "new" : ""}`}
                style={{ top: ri * ROW_H, gridTemplateColumns: tmpl }} title={errors[r.id]}>
                <div className="tg-num" onContextMenu={(e) => openMenu(e, ri, r)}>{ri + 1}</div>
                {cols.map((c, ci) => {
                  const on = ri >= r0 && ri <= r1 && ci >= c0 && ci <= c1; const active = ri === sel.r && ci === sel.c;
                  const isEdit = edit && edit.pos.r === ri && edit.pos.c === ci;
                  const ro = !editable(r, c.key);
                  return (
                    <div key={c.key} role="gridcell" aria-selected={on}
                      className={`tg-cell ${c.key} ${on ? "sel" : ""} ${active ? "act" : ""} ${dk?.has(c.key) ? "dirty" : ""} ${ro ? "ro" : ""} ${c.key === "status" ? `st-${r.status}` : ""}`}
                      style={c.key === "title" ? { paddingLeft: 8 + r.depth * 18 } : undefined}
                      onMouseDown={(e) => { if (edit) { if (!commitText(edit.pos, edit.text)) return; setEdit(null); } if (e.shiftKey) setAnchor((a) => a ?? sel); else setAnchor(null); setSel({ r: ri, c: ci }); box.current?.focus(); }}
                      onDoubleClick={() => startEdit()} onContextMenu={(e) => { if (!isEdit) { setSel({ r: ri, c: ci }); openMenu(e, ri, r); } }}>
                      {!isEdit && !edit && ri === r1 && ci === c1 && !ro && (
                        <span className="tg-fill" title="Drag up or down to copy; double-click to fill down" onMouseDown={startFill} onDoubleClick={(e) => { e.stopPropagation(); fillToEnd(); }} />)}
                      {isEdit ? (
                        <input ref={input} className="tg-input" value={edit.text} list={c.key === "owner" ? "tg-people" : c.key === "status" ? "tg-status" : undefined}
                          placeholder={DATE_COLS.includes(c.key) ? "DDMM" : undefined}
                          onChange={(e) => setEdit({ ...edit, text: e.target.value })} onKeyDown={onEditKey}
                          onBlur={() => { if (edit && commitText(edit.pos, edit.text)) setEdit(null); }} />
                      ) : c.key === "status" && r.kind === "TASK" ? (
                        <span className={`loz ${r.status === "COMPLETE" ? "done" : r.status === "IN_PROGRESS" ? (r.plannedEnd && r.plannedEnd < p.asOf ? "late" : "prog") : r.status === "ON_HOLD" ? "risk" : r.plannedStart && r.plannedStart < p.asOf ? "late" : "todo"}`}>{STATUS_LABEL[r.status]}</span>
                      ) : c.key === "pct" && r.kind === "TASK" ? (
                        <span className="tg-pct"><i style={{ width: `${r.pct * 100}%` }} /><b>{Math.round(r.pct * 100)}%</b></span>
                      ) : c.key === "title" && r.kind === "TASK" && !isNew ? (
                        <span className={`tg-title ${cfg.moduleId && r.moduleId !== cfg.moduleId ? "tg-linked" : ""}`}>
                          {r.title || <em className="muted">New task</em>}
                          {cfg.moduleId && r.moduleId !== cfg.moduleId && <span className="small" title={`Lives in ${r.moduleCode}; shown here as a link. Complete it here and it is complete there.`}> · linked from {r.moduleCode}</span>}
                          {!!r.waiting && r.status !== "COMPLETE" && <span className="loz risk tg-wait" title={`Waiting on ${r.waiting} item(s). Open the task to see why.`}>Waiting {r.waiting}</span>}
                        </span>
                      ) : (
                        cellText(r, c.key) || (c.key === "title" ? <em className="muted">New task</em> : "")
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {!total && <p className="muted tg-empty">No rows in this view.</p>}
      </div>
      {menu && (
        <div className="ctx-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 200) }}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") { setMenu(null); box.current?.focus(); return; }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
              const i = items.indexOf(document.activeElement as HTMLButtonElement);
              items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
            }
          }}>
          {(() => {
            const r = menu.row; const unsaved = created.has(r.id); const isTask = r.kind === "TASK";
            const go = (mode: Mode) => { setMenu(null); setRel({ mode, row: r }); };
            const why = unsaved ? "Save the new row first" : !isTask ? "Sections have no dependencies" : undefined;
            return (<>
              <button role="menuitem" autoFocus disabled={unsaved} title={why} onClick={() => { setMenu(null); router.push(`/tasks/${encodeURIComponent(r.id)}`); }}>Open Task <span className="muted small">Shift+Enter</span></button>
              <hr />
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("blocker")}>Add Dependency (Waiting On)…</button>
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("blocks")}>Holds Up Another Task…</button>
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("link")}>Link to Another Place…</button>
            </>);
          })()}
        </div>
      )}
      {rel && (
        <RelationDialog taskId={rel.row.id} taskLabel={rel.row.ref ?? "this task"} mode={rel.mode} autoDefault={p.autoDefault}
          places={placesFor(rel.row)} onClose={() => { setRel(null); box.current?.focus(); }}
          onDone={(n) => setMsg({ text: n ?? (rel.mode === "link" ? "Linked. The task now also shows in that place." : "Dependency added.") })} />
      )}
      <datalist id="tg-people">{p.people.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id="tg-status">{Object.values(STATUS_LABEL).map((s) => <option key={s} value={s} />)}</datalist>
      <p className="small muted tg-help">
        Type to edit · Enter edit/next · Shift+Enter open task · Tab next cell · Shift+arrows select · Ctrl/Cmd+C/V copy and paste with Excel · Ctrl/Cmd+D fill down ·
        Delete clears · Shift+Delete deletes rows · Right-click (or Shift+F10) for dependencies and links · Ctrl/Cmd+Enter new row · Alt+Shift+→/← indent · Ctrl/Cmd+S save · Dates: DDMM.
      </p>
    </div>
  );
}

/** Owner cells may name several people ("Umar / Sugandha"): any of them counts. */
const mine = (owner: string | null, me: string) => splitOwners(owner).some((n) => n.toLowerCase() === me.toLowerCase());
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
function merge(ps: { id: string; patch: Patch }[]) {
  const m = new Map<string, Patch>();
  for (const x of ps) m.set(x.id, { ...m.get(x.id), ...x.patch });
  return [...m].map(([id, patch]) => ({ id, patch }));
}
function defaultViewName(c: ViewConfig, streams: Stream[]) {
  const m = streams.flatMap((s) => s.modules).find((x) => x.id === c.moduleId);
  const s = streams.find((x) => x.id === c.streamId);
  return m ? `${m.code} Tasks` : s ? s.name : "My View";
}
export type { GridStatus };
