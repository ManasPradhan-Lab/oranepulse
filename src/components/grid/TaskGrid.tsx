"use client";
// The program's master task sheet (Manas 18 Dec): Excel-like keys, paste from Excel, fill down, add rows, indent,
// header sort, module/stream views and saved views. Edits are saved in one batch: on Save (Ctrl/Cmd+S), and by
// auto-save a moment after typing stops (Manas 19 Dec). The sheet ends with blank rows you can type straight into;
// Owner, MS, Status and (on new rows) Module are type-to-filter pick lists. A save merges the new ids into the rows
// in place, so typing goes on while it runs (never reset the rows from props while anything is unsaved).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  cellText, codeOf, COLS, DEFAULT_HIDDEN, MAX_DEPTH, gapCodes, relevel, removeRows, sectionRollup, customCols, filterPicks, isBlankRow, milestonesFor, viewRows, DATE_COLS, normalize, parseCell, parseTsv, rowErrors, STATUS_LABEL, toTsv,
  type Col, type ColKey, type GridMilestone, type GridRow, type GridStatus, type Patch,
} from "@/lib/grid";
import { expectedPct } from "@/lib/progress";
import { isoDate, shortDate } from "@/lib/dates";
import { splitOwners } from "@/lib/assignees";
import { RelationDialog, type Mode, type Place } from "@/components/tasks/Relations";
import { TaskPane } from "./TaskPane";
import { HelpTip } from "@/components/HelpTip";

// Keys and tips behind the toolbar's ⓘ (Manas 19 Dec: keep the screen free of long help lines)
const GRID_HELP = [
  "Type in the blank rows at the bottom to add tasks. Changes save on their own.",
  "Owner, MS, Status, FRD and Gap ID are pick lists: type to filter, ↑/↓ and Enter to choose.",
  "Enter edits and moves down · Tab next cell · Shift+arrows select.",
  "Shift+Enter opens the task details on the right (Esc closes).",
  "Ctrl/Cmd+C / V copy and paste with Excel · drag the corner square or Ctrl/Cmd+D to fill down.",
  "Delete clears cells · click or drag over row numbers (Shift+click for more), then Delete or Shift+Delete deletes rows.",
  "Right-click for task details, subtasks, dependencies and links.",
  "Ctrl/Cmd+Enter new row · Ctrl/Cmd+Shift+Enter subtask · ⇥/⇤ or Alt+Shift+→/← indent: Section ⇄ Task ⇄ Subtask.",
  "Dates: type DDMM (1812 = 18 Dec this year), DDMMYY or DD-MM-YY. Ctrl/Cmd+S saves now.",
];
import { ColOptions, ColResize, useColPrefs } from "./colPrefs";
import { deleteView, saveGrid, saveView, setDefaultView, type SavePayload, type ViewConfig } from "@/server/grid/actions";

type Stream = { id: string; name: string; modules: { id: string; code: string; name: string }[] };
type Milestone = GridMilestone;
type View = { id: string; name: string; shared: boolean; mine: boolean; config: ViewConfig };
type Props = {
  code: string; rows: GridRow[]; streams: Stream[]; milestones: Milestone[]; people: string[];
  views: View[]; defaultViewId: string | null; initial: ViewConfig; userName: string; userId: string;
  canStructure: boolean; canEditAll: boolean; canPublish: boolean; canImport?: boolean; asOf: string; autoDefault: boolean;
  customFields: { slot: number; label: string; type: string }[];
  frds?: { id: string; code: string; title: string; moduleId: string; tip?: string }[];
  gaps?: { id: string; code: string; title: string; detail: string | null; frd: string }[];
};
type Pos = { r: number; c: number };
/** A patch from the grid; moduleId moves a not-yet-saved row to another module. */
type LPatch = Patch & { moduleId?: string };
type Pick = { value: string; label: string; tip?: string };
const BLANK = "blank:";
const AUTOSAVE_MS = 1500;

const OVERSCAN = 12;
let tempSeq = 0;

export function TaskGrid(p: Props) {
  const router = useRouter();
  // Column widths (drag a header edge), Word Wrap and Reset to Default, kept per user (Manas 19 Dec).
  // Rows stay one height so the sheet can scroll 10,000 rows; Word Wrap makes them two lines tall.
  const prefs = useColPrefs(`plan:${p.code}:${p.userId}`);
  const ROW_H = prefs.wrap ? 46 : 30;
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
  // Task details pane (Manas 19 Dec, like Asana): Shift+Enter or right-click › Open Task Details. While it follows the
  // selection, moving in the grid shows the selected task; a task opened from inside the pane stays until you move.
  const [pane, setPane] = useState<{ id: string; follow: boolean } | null>(null);
  const [saveStamp, setSaveStamp] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // Enter/Tab/Esc/a pick close the editor; the blur that follows must not commit the old text again
  const closing = useRef(false);
  const tg = useRef<HTMLDivElement>(null);
  const [chg, setChg] = useState(0); // bumps on every local change; auto-save waits for it to settle
  const bump = () => setChg((c) => c + 1);
  const ver = useRef(new Map<string, number>()); // per-row edit count, to keep edits made while a save runs
  const structVer = useRef(0);
  const [failedChg, setFailedChg] = useState(-1); // a failed save is not retried until something changes
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null); // a row just added: select it and start typing its name
  const [pick, setPick] = useState<{ hi: number; all: boolean; moved: boolean }>({ hi: 0, all: true, moved: false });
  const [comboAt, setComboAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const [boxH, setBoxH] = useState<number | null>(null);

  // New rows nothing was typed into are not changes: they are dropped at save.
  const pending = [...dirty.keys()].filter((id) => !created.has(id)).length + rows.filter((r) => created.has(r.id) && !isBlankRow(r)).length + moved.size + deleted.length;
  // Server data replaced after a save (router.refresh) -> take it when nothing is pending
  const [srcRows, setSrcRows] = useState(p.rows);
  if (p.rows !== srcRows && !pending) { setSrcRows(p.rows); setRows(p.rows); setCreated(new Set()); setDirty(new Map()); setReordered(new Set()); } // adjust state during render (React docs pattern)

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

  const roll = useMemo(() => sectionRollup(rows), [rows]); // section dates and % from its tasks
  const allCols = useMemo(() => [...COLS, ...customCols(p.customFields)], [p.customFields]);
  const hiddenCols = cfg.hidden ?? DEFAULT_HIDDEN;
  const cols = useMemo(() => allCols.filter((c) => !hiddenCols.includes(c.key)), [allCols, hiddenCols]);
  const moduleOf = useMemo(() => new Map(p.streams.flatMap((s) => s.modules.map((m) => [m.id, { ...m, streamId: s.id }]))), [p.streams]);
  const sorted = !!cfg.sort;

  // ---- the view: filter + optional sort (structure edits are off while sorted)
  const real = useMemo(() => viewRows(rows, cfg, p.asOf, p.userName), [rows, cfg, p.asOf, p.userName]);

  const canEditRow = useCallback((r: GridRow) => p.canEditAll || created.has(r.id) || isBlank(r) || mine(r.owner, p.userName), [p.canEditAll, p.userName, created]);
  const editable = (r: GridRow, k: ColKey) => {
    // a row not saved yet can still be moved to another module by typing or picking its code
    if (k === "module") return p.canStructure && r.kind === "TASK" && (isBlank(r) || created.has(r.id));
    const col = allCols.find((c) => c.key === k);
    if (!col || !col.edit || !canEditRow(r)) return false;
    return r.kind === "TASK" || !!col.sectionEdit;
  };

  // ---- blank rows at the bottom of the sheet (Manas 19 Dec): type into one and it becomes a new task
  const lastReal = real[real.length - 1];
  const sectionOf = (r: GridRow | undefined): string | null => {
    let x = r; for (let g = 0; x && g < 5; g++) { if (x.kind === "SECTION") return x.id; const pid: string | null = x.parentId; x = pid ? rows.find((y) => y.id === pid) : undefined; }
    return null;
  };
  const blankModule = cfg.moduleId ?? (cfg.streamId ? (lastReal?.streamId === cfg.streamId ? lastReal.moduleId : p.streams.find((s) => s.id === cfg.streamId)?.modules[0]?.id) : undefined) ?? lastReal?.moduleId ?? p.streams[0]?.modules[0]?.id;
  const showBlanks = p.canStructure && !sorted && !cfg.status && !cfg.owner && !cfg.q && !!blankModule && moduleOf.has(blankModule);
  const blankAt = (i: number): GridRow => {
    const m = moduleOf.get(blankModule!)!;
    return {
      id: `${BLANK}${i}`, ref: null, kind: "TASK", parentId: lastReal?.moduleId === m.id ? sectionOf(lastReal) : null, depth: 0,
      streamId: m.streamId, moduleId: m.id, moduleCode: m.code, title: "", owner: null, ownerId: null, milestone: null,
      plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", gaps: "", sortOrder: 0,
    };
  };
  const nBlank = showBlanks ? Math.max(10, Math.ceil(height / ROW_H) - real.length + 2) : 0;
  const view = [...real, ...Array.from({ length: nBlank }, (_, i) => blankAt(i))];
  /** The row at a view index; past the end, a blank row (a paste from Excel may be longer than the blanks shown). */
  const rowAt = (i: number) => view[i] ?? (showBlanks && i >= real.length ? blankAt(i - real.length) : undefined);

  /** What typed or pasted text does to a cell: module and milestone are checked against this program's lists. */
  const cellPatch = (r: GridRow, k: ColKey, text: string, cfType?: Col["type"]): { patch: LPatch } | { error: string } => {
    if (k === "module") {
      const t = codeOf(text); const m = [...moduleOf.values()].find((x) => x.code.toUpperCase() === t || x.name.toUpperCase() === text.trim().toUpperCase());
      return m ? { patch: { moduleId: m.id } } : { error: t ? `No module "${text.trim()}" in this program. Pick one from the list.` : "A task needs a module." };
    }
    if (k === "milestone") {
      const t = codeOf(text); if (!t) return { patch: { milestone: null } };
      const ok = milestonesFor(p.milestones, r).some((m) => m.code.toUpperCase() === t);
      return ok ? { patch: { milestone: t } } : { error: `No milestone ${t} for ${r.moduleCode}. Pick one from the list (milestones are set up in Program Setup › Milestones).` };
    }
    if (k === "frd") {
      const t = codeOf(text); if (!t) return { patch: { frd: null, frdTitle: null } };
      const f = (p.frds ?? []).find((x) => x.code.toUpperCase() === t || x.title.toUpperCase() === text.trim().toUpperCase());
      if (!f) return { error: `No FRD "${text.trim()}" in this program. Pick one from the list.` };
      // Gap IDs from another FRD do not stay
      const keep = gapCodes(r.gaps ?? "").filter((c) => (p.gaps ?? []).some((g) => g.frd === f.code && g.code.toUpperCase() === c));
      const kept = keep.map((c) => (p.gaps ?? []).find((g) => g.frd === f.code && g.code.toUpperCase() === c)!);
      return { patch: { frd: f.code, frdTitle: f.title, ...(keep.length !== gapCodes(r.gaps ?? "").length ? { gaps: kept.map((g) => g.code).join(", "), gapTitle: kept.map((g) => g.title).join("; ") || null } : {}) } };
    }
    if (k === "gaps") {
      const codes = gapCodes(text); if (!codes.length) return { patch: { gaps: "", gapTitle: null } };
      const pool = (p.gaps ?? []).filter((g) => !r.frd || g.frd === r.frd);
      const found = codes.map((c) => pool.find((g) => g.code.toUpperCase() === c));
      const bad = codes.filter((_, i) => !found[i]);
      if (bad.length) return { error: `Gap ID ${bad.join(", ")} not found${r.frd ? ` in ${r.frd}` : ""}. Pick from the list.` };
      const gs = found as NonNullable<(typeof found)[number]>[];
      const f = !r.frd ? (p.frds ?? []).find((x) => x.code === gs[0].frd) : undefined;
      return { patch: { gaps: gs.map((g) => g.code).join(", "), gapTitle: gs.map((g) => g.title).join("; "), ...(f ? { frd: f.code, frdTitle: f.title } : {}) } };
    }
    return parseCell(k, text, undefined, cfType);
  };
  /** Hover text of FRD and Gap cells: the FRD title, each Gap's title and description. */
  const tipFor = (r: GridRow, k: ColKey): string | undefined => {
    if (k === "detail" && r.detail) return r.detail.slice(0, 1000);
    if ((k === "frd" || k === "frdTitle") && r.frdTitle) return r.frdTitle;
    if ((k === "gaps" || k === "gapTitle") && r.gaps) return gapCodes(r.gaps).map((c) => { const g = (p.gaps ?? []).find((x) => x.code.toUpperCase() === c && (!r.frd || x.frd === r.frd)); return g ? `${g.code}: ${g.title}${g.detail ? `\n${g.detail.slice(0, 300)}` : ""}` : c; }).join("\n\n");
    return undefined;
  };
  /** Pick-list choices for a cell, or null for a plain text cell. */
  const picksFor = (r: GridRow, k: ColKey): Pick[] | null => {
    switch (k) {
      case "owner": return p.people.map((n) => ({ value: n, label: n }));
      case "status": return Object.values(STATUS_LABEL).map((l) => ({ value: l, label: l }));
      case "milestone": return milestonesFor(p.milestones, r).map((m) => ({ value: m.code, label: `${m.code} · ${m.name}` }));
      case "module": return [...moduleOf.values()].map((m) => ({ value: m.code, label: `${m.code} · ${m.name}` }));
      case "frd": return [...(p.frds ?? [])].sort((a, b) => Number(b.moduleId === r.moduleId) - Number(a.moduleId === r.moduleId)).map((f) => ({ value: f.code, label: `${f.code} · ${f.title}`, tip: f.tip ?? f.title }));
      case "gaps": return (p.gaps ?? []).filter((g) => !r.frd || g.frd === r.frd).map((g) => ({ value: g.code, label: `${g.code} · ${g.title}`, tip: g.detail || g.title }));
      default: return null;
    }
  };

  // ---- mutations
  const markDirty = (id: string, keys: ColKey[]) => setDirty((d) => { const n = new Map(d); const s = new Set(n.get(id)); keys.forEach((k) => s.add(k)); n.set(id, s); return n; });

  const applyPatches = (patches: { id: string; patch: LPatch }[]) => {
    if (!patches.length) return;
    // Typing into a blank row makes it a new row, with the blank rows above it, so rows keep their place.
    const blanks = patches.filter((x) => isBlank(x)).map((x) => Number(x.id.slice(BLANK.length)));
    const ids = new Map<string, string>(); const add: GridRow[] = [];
    if (blanks.length) {
      for (let i = 0; i <= Math.max(...blanks); i++) { const id = `new-${++tempSeq}`; ids.set(`${BLANK}${i}`, id); add.push({ ...blankAt(i), id }); }
      setCreated((s) => { const n = new Set(s); add.forEach((r) => n.add(r.id)); return n; });
    }
    const byId = new Map(patches.map((x) => [ids.get(x.id) ?? x.id, x.patch]));
    const modMoves = [...add.map((r) => r.moduleId), ...patches.map((x) => x.patch.moduleId).filter((m): m is string => !!m)];
    if (modMoves.length) { setReordered((s) => new Set([...s, ...modMoves])); structVer.current++; }
    const today = isoDate(new Date());
    for (const id of byId.keys()) ver.current.set(id, (ver.current.get(id) ?? 0) + 1);
    setRows((rs) => [...rs, ...add].map((r) => {
      const raw = byId.get(r.id); if (!raw) return r;
      const { moduleId, ...rest } = raw; let base = r;
      const m = moduleId && moduleId !== r.moduleId ? moduleOf.get(moduleId) : undefined;
      if (m) base = { ...r, moduleId: m.id, moduleCode: m.code, streamId: m.streamId, parentId: null, depth: 0 };
      const patch = r.kind === "TASK" ? normalize(base, rest, today) : { title: rest.title ?? r.title };
      markDirty(r.id, Object.keys(patch) as ColKey[]);
      return { ...base, ...patch };
    }));
    bump();
  };

  const commitText = (pos: Pos, text: string): boolean => {
    const r = view[pos.r]; const col = cols[pos.c];
    if (!r || !col || !editable(r, col.key)) return true;
    if (cellText(r, col.key) === text.trim()) return true; // nothing changed (also leaves an empty new row alone)
    const res = cellPatch(r, col.key, text, col.type);
    if ("error" in res) { setMsg({ text: res.error, bad: true }); return false; }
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
      const row = view[r], col = cols[c]; if (!row || !col || isBlank(row)) continue;
      if (!editable(row, col.key) || col.key === "title" || col.key === "module") { skipped++; continue; }
      const res = cellPatch(row, col.key, "", col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
    }
    applyPatches(merge(patches));
    if (skipped) setMsg({ text: `${skipped} cell(s) could not be cleared (read-only or task names). To delete the row, press Shift+Delete or click its row number and press Delete.` });
  };

  const paste = (text: string) => {
    const grid = parseTsv(text); const patches: { id: string; patch: LPatch }[] = []; const bad: string[] = [];
    const movedTo = new Map<string, string>(); // a Module cell earlier in the pasted row decides which milestones fit
    const { r0, r1, c0, c1 } = range();
    // one value pasted into a range fills the range (Excel behaviour)
    const fill = grid.length === 1 && grid[0].length === 1 && (r1 > r0 || c1 > c0);
    const rowsN = fill ? r1 - r0 + 1 : grid.length, colsN = fill ? c1 - c0 + 1 : Math.max(...grid.map((g) => g.length));
    for (let i = 0; i < rowsN; i++) for (let j = 0; j < colsN; j++) {
      const row = fill ? view[r0 + i] : rowAt(r0 + i), col = cols[c0 + j]; const val = fill ? grid[0][0] : grid[i]?.[j];
      if (!row || !col || val === undefined) continue;
      if (isBlank(row) && !val.trim()) continue; // empty cells pasted into blank rows stay empty
      if (!editable(row, col.key)) { if (!isBlank(row)) bad.push(`${row.ref ?? "row"} ${col.label}: read-only`); continue; }
      const mid = movedTo.get(row.id); const m = mid ? moduleOf.get(mid) : undefined;
      const res = cellPatch(m ? { ...row, moduleId: m.id, streamId: m.streamId, moduleCode: m.code } : row, col.key, val, col.type);
      if ("error" in res) bad.push(`${row.ref ?? `row ${r0 + i + 1}`} ${col.label}: ${res.error}`);
      else { patches.push({ id: row.id, patch: res.patch }); if (res.patch.moduleId) movedTo.set(row.id, res.patch.moduleId); }
    }
    applyPatches(merge(patches));
    setAnchor({ r: r0, c: c0 }); setSel({ r: Math.max(r0, Math.min(Math.max(view.length, real.length + rowsN) - 1, r0 + rowsN - 1)), c: Math.min(cols.length - 1, c0 + colsN - 1) });
    setMsg(bad.length ? { text: `Pasted ${patches.length} cell(s); ${bad.length} skipped. ${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "…" : ""}`, bad: true } : { text: `Pasted ${patches.length} cell(s). They save on their own in a moment.` });
  };

  const fillDown = () => {
    const { r0, r1, c0, c1 } = range(); if (r1 === r0) return;
    const patches: { id: string; patch: LPatch }[] = [];
    for (let c = c0; c <= c1; c++) {
      const src = view[r0], col = cols[c]; const text = cellText(src, col.key);
      for (let r = r0 + 1; r <= r1; r++) {
        const row = view[r]; if (!editable(row, col.key) || (col.key === "title" && !text)) continue;
        const res = cellPatch(row, col.key, text, col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
      }
    }
    applyPatches(merge(patches));
  };

  // Excel-style fill handle (Manas 19 Dec): drag the small square at the bottom-right of the selection up or down to
  // copy the selected cells into the rows dragged over; double-click it to fill down to the last row of the sheet.
  const fillRows = (src: number, from: number, to: number, c0: number, c1: number) => {
    const patches: { id: string; patch: LPatch }[] = [];
    for (let c = c0; c <= c1; c++) {
      const col = cols[c]; const text = cellText(view[src], col.key);
      for (let r = from; r <= to; r++) {
        const row = view[r]; if (!row || r === src || !editable(row, col.key) || col.key === "title") continue;
        const res = cellPatch(row, col.key, text, col.type); if ("patch" in res) patches.push({ id: row.id, patch: res.patch });
      }
    }
    applyPatches(merge(patches));
    if (patches.length) setMsg({ text: `Filled ${patches.length} cell(s).` });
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
  // double-click fills down to the last task, not into the blank rows
  const fillToEnd = () => { const { r1, c0, c1 } = range(); const end = Math.max(r1, real.length - 1); fillRows(r1, r1 + 1, end, c0, c1); setSel({ r: end, c: c1 }); };

  const copy = () => {
    const { r0, r1, c0, c1 } = range(); const out: string[][] = [];
    for (let r = r0; r <= r1; r++) { const row = view[r]; if (!row || isBlank(row)) continue; out.push(cols.slice(c0, c1 + 1).map((c) => cellText(row, c.key))); }
    return toTsv(out);
  };

  // ---- structure: add row, indent/outdent, delete
  const structureBlocked = () => {
    if (!p.canStructure) { setMsg({ text: "Only plan editors can add, move or delete rows.", bad: true }); return true; }
    if (sorted) { setMsg({ text: "Clear the sort first: rows can be added or moved only in plan order.", bad: true }); return true; }
    return false;
  };

  /** Adds a row under the selected one (same level), or, with `ms`, a task for that milestone at the end of its tasks. */
  const addRow = (section = false, ms?: Milestone) => {
    if (structureBlocked()) return;
    const sr = view[sel.r]; const cur = sr && !isBlank(sr) ? sr : lastReal;
    let moduleId: string | undefined = cur?.moduleId ?? blankModule;
    if (ms) {
      const inStream = (m?: string) => !!m && (!ms.streamId || moduleOf.get(m)?.streamId === ms.streamId);
      moduleId = ms.moduleId ?? (inStream(cfg.moduleId) ? cfg.moduleId : inStream(cur?.moduleId) ? cur!.moduleId : ms.streamId ? p.streams.find((s) => s.id === ms.streamId)?.modules[0]?.id : moduleId);
    }
    if (!moduleId || !moduleOf.has(moduleId)) { setMsg({ text: ms ? `Milestone ${ms.code} has no module to put tasks in. Add modules in Program Setup first.` : "Add streams and modules in Program Setup first.", bad: true }); return; }
    const m = moduleOf.get(moduleId)!;
    // where it goes: after the milestone's last task in that module, else the module's last row; or after the current row
    const anchorRow = ms
      ? [...rows].reverse().find((r) => r.moduleId === moduleId && r.milestone === ms.code) ?? [...rows].reverse().find((r) => r.moduleId === moduleId) ?? null
      : cur ?? null;
    const sameModule = anchorRow?.moduleId === moduleId;
    // a new task goes under the current row's parent (same level); it inherits owner, milestone and dates (Manas: subtasks inherit)
    // section rows do not count as a level: tasks under a section start at depth 0 (as imported)
    const parent = ms ? null : cur?.kind === "SECTION" ? cur : cur?.parentId ? rows.find((r) => r.id === cur.parentId) ?? null : null;
    const id = `new-${++tempSeq}`;
    const nr: GridRow = ms
      ? { ...blankAt(0), id, streamId: m.streamId, moduleId, moduleCode: m.code, parentId: sameModule ? sectionOf(anchorRow!) : null, milestone: ms.code }
      : {
        id, ref: null, kind: section ? "SECTION" : "TASK", parentId: section ? null : parent?.id ?? null, depth: section || !cur || cur.kind === "SECTION" ? 0 : cur.depth,
        streamId: m.streamId, moduleId, moduleCode: m.code, title: section ? "New Section" : "",
        owner: section ? null : (cur?.kind === "TASK" ? cur.owner : parent?.owner) ?? null, ownerId: null,
        milestone: section ? null : cur?.milestone ?? null, plannedStart: section ? null : cur?.plannedStart ?? null, plannedEnd: section ? null : cur?.plannedEnd ?? null,
        actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", gaps: "", sortOrder: 0,
      };
    setRows((rs) => {
      // insert after the anchor row and its subtree
      const at = anchorRow ? rs.findIndex((r) => r.id === anchorRow.id) : rs.length - 1;
      let end = at;
      if (anchorRow && at >= 0 && anchorRow.kind === "TASK") { const d = anchorRow.depth; while (end + 1 < rs.length && rs[end + 1].moduleId === anchorRow.moduleId && rs[end + 1].depth > d) end++; }
      const n = [...rs]; n.splice(end + 1, 0, nr); return n;
    });
    setCreated((s) => new Set(s).add(id));
    setReordered((s) => new Set(s).add(moduleId));
    structVer.current++; bump();
    setFocusId(id);
  };

  // Indent/outdent (Manas 19 Dec): Section ⇄ Task ⇄ Subtask; the rows under it move with it.
  /** Asana-style (Manas 19 Dec): break a task into a subtask under it. It takes the task's owner, milestone and dates.
   *  From the task pane it comes with its name and focus stays in the pane; otherwise the new row is selected for typing. */
  const addSubtask = (r0?: GridRow, title?: string): string | null => {
    const fail = (text: string) => { if (!title) setMsg({ text, bad: true }); return text; };
    if (!p.canStructure) return fail("You can't add rows in this program.");
    if (sorted) return fail("Clear the sort first: rows are added in plan order.");
    const cur = r0 ?? view[sel.r];
    if (!cur || isBlank(cur) || cur.kind !== "TASK") return fail("Select a task first, then add a subtask under it.");
    if (cur.depth >= MAX_DEPTH) return fail("Tasks nest at most three levels. Add it under the parent task instead.");
    const id = `new-${++tempSeq}`;
    const nr: GridRow = { ...blankAt(0), id, streamId: cur.streamId, moduleId: cur.moduleId, moduleCode: cur.moduleCode, parentId: cur.id, depth: cur.depth + 1,
      title: title?.trim().slice(0, 500) ?? "", owner: cur.owner, milestone: cur.milestone, plannedStart: cur.plannedStart, plannedEnd: cur.plannedEnd };
    setRows((rs) => {
      const at = rs.findIndex((r) => r.id === cur.id); let end = at;
      while (end + 1 < rs.length && rs[end + 1].moduleId === cur.moduleId && rs[end + 1].depth > cur.depth) end++;
      const n = [...rs]; n.splice(end + 1, 0, nr); return n;
    });
    setCreated((s) => new Set(s).add(id));
    setReordered((s) => new Set(s).add(cur.moduleId));
    structVer.current++; bump();
    if (!title) setFocusId(id);
    return null;
  };

  const indent = (dir: 1 | -1) => {
    if (structureBlocked()) return;
    const r = view[sel.r]; if (!r || isBlank(r)) return;
    const res = relevel(rows, r.id, dir);
    if ("error" in res) { setMsg({ text: res.error, bad: true }); return; }
    const was = r.kind; const now = res.rows.find((x) => x.id === r.id)!;
    setRows(res.rows);
    setMoved((s) => new Set([...s, ...[...res.changed].filter((id) => !created.has(id))]));
    if (was !== now.kind) setMsg({ text: now.kind === "SECTION" ? `"${r.title.slice(0, 40)}" is now a section.` : `"${r.title.slice(0, 40)}" is now a task.` });
    structVer.current++; bump();
  };

  // Deleting rows (Manas 19 Dec: "should be easy"): Shift+Delete, Delete on whole rows picked by their row numbers,
  // the Delete Rows button or the right-click menu. Rows not saved yet go without asking; saved rows ask once.
  const deleteRows = (only?: GridRow[]) => {
    if (structureBlocked()) return;
    const { r0, r1 } = range(); const sel_ = (only ?? view.slice(r0, r1 + 1)).filter((r) => !isBlank(r));
    if (!sel_.length) { setMsg({ text: "Select the rows to delete: click a row number, Shift+click another to select several.", bad: true }); return; }
    const saved = sel_.filter((r) => !created.has(r.id));
    if (saved.length && !window.confirm(`Delete ${sel_.length} row(s)? ${sel_.slice(0, 3).map((r) => r.ref ?? (r.title || "new row")).join(", ")}${sel_.length > 3 ? "…" : ""}\nTheir subtasks move up a level.`)) return;
    const ids = new Set(sel_.map((r) => r.id));
    // rows under a deleted row (subtasks, a section's tasks) move up a level and are saved as moves
    const { rows: kept, changed } = removeRows(rows, ids);
    setRows(kept);
    if (changed.size) setMoved((m) => new Set([...m, ...[...changed].filter((id) => !created.has(id))]));
    setDeleted((d) => [...d, ...sel_.filter((r) => !created.has(r.id))]);
    setCreated((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; });
    setAnchor(null); setSel((x) => ({ r: Math.min(r0, Math.max(0, view.length - 1 - sel_.length)), c: x.c }));
    setMsg({ text: `Deleted ${sel_.length} row(s).` });
    structVer.current++; bump();
  };
  /** Whole rows are selected (row numbers clicked): Delete then deletes the rows instead of clearing cells. */
  const wholeRows = () => { const { c0, c1 } = range(); return c0 === 0 && c1 === cols.length - 1 && cols.length > 1; };
  // drag over cells or row numbers to select a block, as in Excel
  const dragging = useRef<"cells" | "rows" | null>(null);
  const startDrag = (k: "cells" | "rows") => {
    dragging.current = k;
    const up = () => { dragging.current = null; document.removeEventListener("mouseup", up); };
    document.addEventListener("mouseup", up);
  };
  const pickRows = (ri: number, extend: boolean) => {
    if (edit) { if (!commitText(edit.pos, edit.text)) return; closing.current = true; setEdit(null); }
    const from = extend ? (anchor ?? sel).r : ri;
    setAnchor({ r: from, c: 0 }); setSel({ r: ri, c: cols.length - 1 }); box.current?.focus();
  };

  // ---- save: on Save / Ctrl+S, and by itself a moment after the last change (auto = true)
  const save = (auto = false) => {
    if (saving) return;
    if (!pending) { if (!auto) setMsg({ text: savedAt ? `Saved. All changes are saved (last save ${savedAt}).` : "Saved. There are no unsaved changes." }); return; }
    const isNew = (r: GridRow) => created.has(r.id) && !isBlankRow(r);
    const rowErr: Record<string, string> = {};
    for (const r of rows) if ((dirty.has(r.id) && !created.has(r.id)) || isNew(r)) { const e = rowErrors(r); if (e.length) rowErr[r.id] = e.join(" "); if (r.kind === "TASK" && !r.title.trim()) rowErr[r.id] = "Give the new task a name."; }
    if (Object.keys(rowErr).length) {
      setErrors(rowErr); setFailedChg(chg);
      const first = Object.values(rowErr)[0];
      setMsg({ text: `${auto ? "Not saved yet" : "Nothing was saved"}: ${Object.keys(rowErr).length} row(s) need fixing (marked red). ${first}`, bad: true }); return;
    }
    const sent = new Set(rows.filter(isNew).map((r) => r.id));
    const keep = (id: string | null) => (id && created.has(id) && !sent.has(id) ? null : id); // a parent that is still an empty new row
    const pick = (r: GridRow, keys: Iterable<ColKey>) => { const o: Record<string, unknown> = {}; for (const k of keys) if (k in r && k !== "module" && k !== "ref" && k !== "frdTitle" && k !== "gapTitle") o[k] = r[k as keyof GridRow]; return o as Patch; };
    const payload: SavePayload = {
      program: p.code,
      updates: [...dirty].filter(([id]) => !created.has(id) && rows.some((r) => r.id === id)).map(([id, keys]) => ({ id, patch: pick(rows.find((r) => r.id === id)!, keys) })),
      creates: rows.filter((r) => sent.has(r.id)).map((r) => ({ tempId: r.id, moduleId: r.moduleId, parentId: keep(r.parentId), kind: r.kind, depth: keep(r.parentId) ? r.depth : 0, patch: pick(r, ["title", "owner", "milestone", "plannedStart", "plannedEnd", "actualStart", "actualEnd", "pct", "status", "frd", "gaps", "detail", ...p.customFields.map((f) => `cf${f.slot}` as ColKey)]) })),
      moves: rows.filter((r) => moved.has(r.id) && !created.has(r.id)).map((r) => ({ id: r.id, parentId: keep(r.parentId), depth: r.depth, kind: r.kind })),
      order: Object.fromEntries([...reordered].map((m) => [m, rows.filter((r) => r.moduleId === m && (!created.has(r.id) || sent.has(r.id))).map((r) => r.id)])),
      deletes: deleted.map((r) => r.id),
    };
    const snapVer = new Map(ver.current), snapStruct = structVer.current, at = chg;
    const sentUpd = new Set(payload.updates.map((u) => u.id)), sentDel = new Set(payload.deletes);
    startSave(async () => {
      const res = await saveGrid(payload);
      if (!res.ok) { setErrors(res.rowErrors ?? {}); setFailedChg(at); setMsg({ text: res.error, bad: true }); return; }
      // Merge in place: new rows take their real ids and refs; anything edited while the save ran stays unsaved.
      const map = res.created; const to = (id: string) => map[id]?.id ?? id;
      const changed = (id: string) => (ver.current.get(id) ?? 0) !== (snapVer.get(id) ?? 0);
      for (const [tmp, n] of Object.entries(map)) { const v = ver.current.get(tmp); if (v != null) { ver.current.set(n.id, v); snapVer.set(n.id, snapVer.get(tmp) ?? 0); ver.current.delete(tmp); } }
      setRows((rs) => rs.map((r) => {
        const n = map[r.id]; const pid = r.parentId ? to(r.parentId) : null;
        return n ? { ...r, id: n.id, ref: n.ref, parentId: pid } : pid !== r.parentId ? { ...r, parentId: pid } : r;
      }));
      setDirty((d) => {
        const n = new Map<string, Set<ColKey>>();
        for (const [id, keys] of d) {
          if (map[id]) { if (changed(map[id].id)) n.set(map[id].id, keys); continue; }
          if (sentUpd.has(id) && !changed(id)) continue;
          n.set(id, keys);
        }
        return n;
      });
      setCreated((c) => new Set([...c].filter((id) => !map[id])));
      if (structVer.current === snapStruct) { setMoved(new Set()); setReordered(new Set()); }
      else { setMoved((m) => new Set([...m].map(to))); }
      setDeleted((d) => d.filter((r) => !sentDel.has(r.id)));
      setFocusId((f) => (f ? to(f) : f));
      setErrors({}); setFailedChg(-1);
      setSavedAt(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
      setSaveStamp((n) => n + 1);
      setMsg(auto ? null : { text: `Saved. ${res.saved} change(s) written to the Project Log.` });
      router.refresh();
    });
  };
  const saveRef = useRef(save);
  // Save button (Manas 19 Dec: clicking Save must save and say so): finish the cell being typed in first
  const clickSave = () => {
    if (edit) { if (!commitText(edit.pos, edit.text)) return; closing.current = true; setEdit(null); }
    setTimeout(() => saveRef.current(false), 0);
  };
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    if (!pending || edit || saving || failedChg === chg) return;
    const t = setTimeout(() => saveRef.current(true), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [chg, edit, saving, pending, failedChg]);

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
  function ensureVisible(r: number) {
    const el = box.current; if (!el) return;
    const top = r * ROW_H, head = ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H + head > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H + head - el.clientHeight;
  }
  const startEdit = (text?: string) => {
    const r = view[sel.r], c = cols[sel.c]; if (!r || !c) return;
    if (!editable(r, c.key)) { setMsg({ text: canEditRow(r) ? `${c.label} cannot be edited here.` : "You can edit only your own tasks.", bad: true }); return; }
    const cur = cellText(r, c.key); const picks = picksFor(r, c.key);
    setPick({ hi: text === undefined && picks ? Math.max(0, picks.findIndex((x) => x.value === cur || x.value === codeOf(cur))) : 0, all: text === undefined, moved: false });
    closing.current = false;
    setEdit({ pos: sel, text: text ?? cur });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (edit) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); clickSave(); return; }
    if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); startEdit(); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); fillDown(); return; }
    if (mod && e.key === "Enter") { e.preventDefault(); if (e.shiftKey) addSubtask(); else addRow(); return; }
    if (e.altKey && e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); indent(e.key === "ArrowRight" ? 1 : -1); return; }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault(); const r = view[sel.r]; if (!r) return;
      const b = box.current!.getBoundingClientRect();
      setMenu({ x: b.left + 120, y: b.top + 40 + (sel.r + 1) * ROW_H - box.current!.scrollTop, row: r }); return;
    }
    if (pane && !pane.follow && e.key.startsWith("Arrow")) setPane({ ...pane, follow: true });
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
        if (e.shiftKey) { const r = view[sel.r]; if (r && !created.has(r.id) && !isBlank(r)) setPane({ id: r.id, follow: true }); else if (r) setMsg({ text: "Type the task's name first; details open once it is saved." }); }
        else startEdit();
        return;
      case "F2": e.preventDefault(); startEdit(); return;
      case "Delete": case "Backspace":
        e.preventDefault();
        if (e.shiftKey || wholeRows()) deleteRows(); else clearSel();
        return;
      case "Escape": if (pane && !anchor) setPane(null); setAnchor(null); return;
    }
    if (e.key.length === 1 && !e.altKey) { e.preventDefault(); startEdit(e.key); }
  };

  // the pick list under the cell being edited (Owner, MS, Status, and Module on new rows)
  const editRow = edit ? view[edit.pos.r] : undefined; const editCol = edit ? cols[edit.pos.c] : undefined;
  const allPicks = editRow && editCol ? picksFor(editRow, editCol.key) : null;
  // Gap ID holds several codes: the list searches and fills the part after the last comma
  const multi = editCol?.key === "gaps";
  const lastPart = edit ? (multi ? edit.text.split(/[,;]/).pop() ?? "" : edit.text) : "";
  const withPrefix = (v: string) => { if (!multi || !edit) return v; const i = Math.max(edit.text.lastIndexOf(","), edit.text.lastIndexOf(";")); return i < 0 ? v : `${edit.text.slice(0, i + 1)} ${v}`; };
  const shown = allPicks && edit ? (pick.all ? allPicks : filterPicks(allPicks, lastPart)).slice(0, 200) : null;
  const comboKey = edit && allPicks ? `${edit.pos.r}:${edit.pos.c}` : "";
  useLayoutEffect(() => {
    const f = requestAnimationFrame(() => {
      const b = comboKey ? input.current?.getBoundingClientRect() : undefined;
      setComboAt(b ? { top: b.bottom + 2, left: b.left, width: Math.max(b.width, 240) } : null);
    });
    return () => cancelAnimationFrame(f);
  }, [comboKey]);
  const choose = (value: string) => {
    if (!edit) return;
    if (!commitText(edit.pos, value)) return;
    closing.current = true; setEdit(null); box.current?.focus();
  };

  const onEditKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!edit) return;
    if (e.key === "Escape") { e.preventDefault(); closing.current = true; setEdit(null); box.current?.focus(); return; }
    if (shown?.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault(); const n = shown.length;
      setPick((x) => ({ ...x, moved: true, hi: (Math.min(x.hi, n - 1) + (e.key === "ArrowDown" ? 1 : n - 1)) % n })); return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      // typed or arrowed in the list: take the highlighted choice; otherwise the text as it is
      const chosen = shown?.length && (pick.moved || (!pick.all && lastPart.trim())) ? withPrefix(shown[Math.min(pick.hi, shown.length - 1)].value) : edit.text;
      if (!commitText(edit.pos, chosen)) return;
      closing.current = true; setEdit(null); box.current?.focus();
      if (e.key === "Enter") move(e.shiftKey ? -1 : 1, 0, false); else move(0, e.shiftKey ? -1 : 1, false);
    }
  };

  useEffect(() => { if (edit) { input.current?.focus(); const l = input.current?.value.length ?? 0; input.current?.setSelectionRange(l, l); } }, [edit]);

  // a row just added: select it and start typing its name (it may be hidden by a filter)
  useEffect(() => {
    if (!focusId) return;
    const i = view.findIndex((r) => r.id === focusId);
    const f = requestAnimationFrame(() => {
      setFocusId(null);
      if (i < 0) { setMsg({ text: "Row added. The current filter hides it: clear the filter to see it." }); return; }
      const c = cols.findIndex((x) => x.key === "title");
      setSel({ r: i, c }); setAnchor(null); ensureVisible(i); closing.current = false; setEdit({ pos: { r: i, c }, text: "" }); setPick({ hi: 0, all: true, moved: false });
    });
    return () => cancelAnimationFrame(f);
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const widths = cols.map((c) => prefs.widthOf(c.key, c.width));
  const tmpl = `36px ${widths.map((w) => `${w}px`).join(" ")}`;
  const modules = cfg.streamId ? p.streams.find((s) => s.id === cfg.streamId)?.modules ?? [] : p.streams.flatMap((s) => s.modules);
  const noModules = moduleOf.size === 0; const hasMsg = !!msg;
  // "+ Task for milestone": the milestones of the stream or module in view (all of them in All Tasks)
  const msChoices = p.milestones.filter((m) => cfg.moduleId ? milestonesFor([m], { moduleId: cfg.moduleId, streamId: moduleOf.get(cfg.moduleId)?.streamId ?? "" }).length > 0 : !cfg.streamId || !m.streamId || m.streamId === cfg.streamId);
  const msLabel = (m: Milestone) => `${m.code} · ${m.name}${m.moduleId ? ` (${moduleOf.get(m.moduleId)?.code ?? ""})` : m.streamId ? ` (${p.streams.find((s) => s.id === m.streamId)?.name ?? ""})` : ""}`;
  const status = saving ? "Saving…" : pending ? (failedChg === chg ? "Not saved: fix the rows marked red." : `${pending} unsaved change(s), saving in a moment…`) : savedAt ? `All changes saved (${savedAt}).` : "";
  const importLinks = p.canImport && (<>
    <Link className="btn sm" href={`/programs/${p.code}/import`} title="Upload the Pulse task template (Excel) to add tasks; download the template there">Import</Link>
    <a className="btn sm" href={`/api/import/export?program=${encodeURIComponent(p.code)}`} download title="One .xlsx with the whole programme (tasks, streams, modules, milestones, team); edit it and upload it again on Import">Download Whole Programme</a>
    <Link className="btn sm" href={`/programs/${p.code}/update`} title="Download the whole plan to Excel, change it and upload it again">Update Plan</Link>
  </>);

  // the sheet fills the screen down to the buttons under it (Manas 19 Dec)
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current, wrap = tg.current; if (!el || !wrap) return;
      const top = el.getBoundingClientRect().top, tail = wrap.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
      setBoxH(Math.max(320, Math.floor(window.innerHeight - top - tail - 20)));
    };
    fit(); window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [hasMsg, strip.length, noModules]);

  const sortBy = (k: ColKey) => {
    if (pending && !cfg.sort) setMsg({ text: "Sorted view: adding, indenting and deleting rows is off until the sort is cleared." });
    setCfg((c) => ({ ...c, sort: c.sort?.col !== k ? { col: k, dir: "asc" } : c.sort.dir === "asc" ? { col: k, dir: "desc" } : null }));
  };

  const selRow = view[sel.r];
  const paneId = pane ? (pane.follow && selRow && !isBlank(selRow) && !created.has(selRow.id) ? selRow.id : pane.id) : null;
  /** A field typed in the task pane: same checks as typing in the cell, then the row updates and auto-saves. */
  const paneEdit = (id: string, k: ColKey, text: string): string | null => {
    const r = rows.find((x) => x.id === id);
    if (!r || !editable(r, k)) return "You can't change this field.";
    if (cellText(r, k) === text.trim()) return null;
    const col = allCols.find((c) => c.key === k);
    const res = cellPatch(r, k, text, col?.type);
    if ("error" in res) return res.error;
    applyPatches([{ id: r.id, patch: res.patch }]);
    return null;
  };

  return (
    <div className="tg" ref={tg}>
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
              {p.canStructure && <button className="tg-ms-add" onClick={() => addRow(false, m)} title={`Add a task for ${m.code}`} aria-label={`Add a task for ${m.code}`}>+</button>}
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
              <label key={c.key} className="pop-row"><input type="checkbox" checked={!hiddenCols.includes(c.key)}
                onChange={(e) => setCfg((x) => { const h = x.hidden ?? DEFAULT_HIDDEN; return { ...x, hidden: e.target.checked ? h.filter((k) => k !== c.key) : [...h, c.key] }; })} /> {c.label}</label>
            ))}
            {!p.customFields.length && <p className="small muted">No custom fields yet. Add them in Program Settings › Custom Fields.</p>}
          </div>
        </details>
        <ColOptions wrap={prefs.wrap} setWrap={prefs.setWrap} reset={prefs.reset} changed={prefs.changed} />
        <span className="grow" />
        <span className="small muted">{real.length.toLocaleString()} rows</span>
        <HelpTip title="Plan Grid keys and tips" items={GRID_HELP} />
        <a className="btn sm" href={`/api/grid/export?program=${encodeURIComponent(p.code)}&cfg=${encodeURIComponent(JSON.stringify(cfg))}`}
          title={pending ? "Exports the saved data. Save first to include your edits." : "Download the rows in this view as an Excel file"}>Export to Excel</a>
        {importLinks}
        {p.canStructure && msChoices.length > 0 && (
          <select value="" aria-label="Add a task for a milestone" className="tg-addms" onChange={(e) => { const m = p.milestones.find((x) => x.id === e.target.value); if (m) addRow(false, m); }}>
            <option value="">+ Task for Milestone…</option>{msChoices.map((m) => <option key={m.id} value={m.id}>{msLabel(m)}</option>)}
          </select>)}
        {p.canStructure && <><button className="btn sm" onClick={() => addRow()} title="Ctrl/Cmd+Enter">+ Row</button><button className="btn sm" onClick={() => addSubtask()} title="Break the selected task into a subtask (Ctrl/Cmd+Shift+Enter)">+ Subtask</button><button className="btn sm" onClick={() => addRow(true)}>+ Section</button>
          <button className="btn sm danger" onClick={() => deleteRows()} title="Delete the selected rows (Shift+Delete)">Delete Rows</button>
          <button className="btn sm" onClick={() => indent(-1)} title="Outdent (Alt+Shift+←): subtask → task → section">⇤</button><button className="btn sm" onClick={() => indent(1)} title="Indent (Alt+Shift+→): section → task → subtask">⇥</button></>}
        <button className="btn sm" onClick={discard} disabled={!pending || saving}>Discard</button>
        <button className="btn primary sm" onClick={clickSave} disabled={saving} title="Ctrl/Cmd+S. Changes also save on their own a moment after you stop typing.">{saving ? "Saving…" : `Save${pending ? ` (${pending})` : ""}`}</button>
      </div>
      {msg && <div className={`tg-msg ${msg.bad ? "bad" : ""}`} role="status">{msg.text}</div>}
      {noModules && (
        <div className="notice">This program has no streams or modules yet, so there is nowhere to put tasks.{" "}
          <Link href={`/programs/${p.code}/setup?mode=wizard&step=streams`}>Add streams, modules and milestones in Program Setup</Link>, then come back to type tasks here{p.canImport ? <>, or <Link href={`/programs/${p.code}/import`}>import the task template</Link></> : null}.
        </div>)}

      <div className={`tg-box${prefs.wrap ? " wrap" : ""}`} ref={box} tabIndex={0} style={boxH ? { height: boxH } : undefined} onKeyDown={onKey} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        role="grid" aria-rowcount={total} aria-colcount={cols.length} aria-label="Task sheet">
        <div className="tg-head" style={{ gridTemplateColumns: tmpl }} role="row">
          <div className="tg-num" />
          {cols.map((c) => (
            <button key={c.key} role="columnheader" className="tg-th" onClick={() => sortBy(c.key)} aria-sort={cfg.sort?.col === c.key ? (cfg.sort.dir === "asc" ? "ascending" : "descending") : "none"}>
              {c.label}{cfg.sort?.col === c.key ? (cfg.sort.dir === "asc" ? " ▲" : " ▼") : ""}
              <ColResize width={prefs.widthOf(c.key, c.width)} label={c.label} onResize={(w) => prefs.setWidth(c.key, w)} />
            </button>
          ))}
        </div>
        <div style={{ height: total * ROW_H, position: "relative" }}>
          {view.slice(first, last).map((r, i) => {
            const ri = first + i; const dk = dirty.get(r.id); const isNew = created.has(r.id); const blank = isBlank(r);
            return (
              <div key={r.id} role="row" aria-rowindex={ri + 1} className={`tg-row ${r.kind === "SECTION" ? "sec" : blank ? "" : r.depth ? "sub" : "task"} ${errors[r.id] ? "err" : ""} ${isNew ? "new" : ""} ${blank ? "blank" : ""}`}
                style={{ top: ri * ROW_H, height: ROW_H, gridTemplateColumns: tmpl }} title={errors[r.id]}>
                <div className="tg-num" title="Click to select the row, Shift+click to select several; then Delete removes them"
                  onMouseDown={(e) => { e.preventDefault(); pickRows(ri, e.shiftKey); if (e.button === 0) startDrag("rows"); }}
                  onMouseEnter={() => { if (dragging.current === "rows") setSel({ r: ri, c: cols.length - 1 }); }} onContextMenu={(e) => { if (!(ri >= r0 && ri <= r1)) pickRows(ri, false); openMenu(e, ri, r); }}>{ri + 1}</div>
                {cols.map((c, ci) => {
                  const on = ri >= r0 && ri <= r1 && ci >= c0 && ci <= c1; const active = ri === sel.r && ci === sel.c;
                  const isEdit = edit && edit.pos.r === ri && edit.pos.c === ci;
                  const ro = !editable(r, c.key);
                  return (
                    <div key={c.key} role="gridcell" aria-selected={on} title={tipFor(r, c.key)}
                      className={`tg-cell ${c.key} ${on ? "sel" : ""} ${active ? "act" : ""} ${dk?.has(c.key) ? "dirty" : ""} ${ro ? "ro" : ""} ${c.key === "status" ? `st-${r.status}` : ""}`}
                      style={c.key === "title" ? { paddingLeft: 8 + r.depth * 18 } : undefined}
                      onMouseEnter={() => { if (dragging.current) { setSel({ r: ri, c: dragging.current === "rows" ? cols.length - 1 : ci }); } }}
                      onMouseDown={(e) => { if (!e.shiftKey && e.button === 0) startDrag("cells"); if (edit) { if (!commitText(edit.pos, edit.text)) return; closing.current = true; setEdit(null); } if (e.shiftKey) setAnchor((a) => a ?? sel); else setAnchor(null); setSel({ r: ri, c: ci }); if (pane && !pane.follow) setPane({ ...pane, follow: true }); box.current?.focus(); }}
                      onDoubleClick={() => startEdit()} onContextMenu={(e) => { if (!isEdit) { setSel({ r: ri, c: ci }); openMenu(e, ri, r); } }}>
                      {!isEdit && !edit && ri === r1 && ci === c1 && !ro && (
                        <span className="tg-fill" title="Drag up or down to copy; double-click to fill down" onMouseDown={startFill} onDoubleClick={(e) => { e.stopPropagation(); fillToEnd(); }} />)}
                      {c.key === "title" && !blank && !isEdit && <i className={`tg-ico ${r.kind === "SECTION" ? "sec" : r.depth ? "sub" : "task"}`} title={r.kind === "SECTION" ? "Section" : r.depth ? "Subtask" : "Task"} aria-hidden />}
                      {isEdit ? (
                        <input ref={input} className="tg-input" value={edit.text} role={shown ? "combobox" : undefined} aria-expanded={shown ? true : undefined}
                          placeholder={DATE_COLS.includes(c.key) ? "DDMM" : shown ? "Type to search…" : undefined}
                          onChange={(e) => { setEdit({ ...edit, text: e.target.value }); setPick({ hi: 0, all: false, moved: false }); }} onKeyDown={onEditKey}
                          onBlur={() => { if (closing.current) { closing.current = false; return; } if (edit && commitText(edit.pos, edit.text)) setEdit(null); }} />
                      ) : blank ? (
                        c.key === "title" && ri === real.length ? <em className="muted">Type a new task here…</em> : c.key === "module" ? <span className="muted">{r.moduleCode}</span> : ""
                      ) : r.kind === "SECTION" && roll.has(r.id) && (DATE_COLS.includes(c.key) || c.key === "pct") ? (
                        <span className="tg-roll" title="From the tasks in this section">{c.key === "pct" ? `${Math.round(roll.get(r.id)!.pct * 100)}%` : (() => { const v = roll.get(r.id)![c.key as "plannedStart"]; return v ? shortDate(v) : ""; })()}</span>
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
            const r = menu.row; const unsaved = created.has(r.id) || isBlank(r); const isTask = r.kind === "TASK";
            const go = (mode: Mode) => { setMenu(null); setRel({ mode, row: r }); };
            const why = unsaved ? "Save the new row first" : !isTask ? "Sections have no dependencies" : undefined;
            return (<>
              <button role="menuitem" autoFocus disabled={unsaved} title={unsaved ? "Save the new row first" : undefined} onClick={() => { setMenu(null); setPane({ id: r.id, follow: true }); box.current?.focus(); }}>Open Task Details <span className="muted small">Shift+Enter</span></button>
              <button role="menuitem" disabled={unsaved} onClick={() => { setMenu(null); router.push(`/tasks/${encodeURIComponent(r.id)}`); }}>Open Full Page</button>
              {p.canStructure && <button role="menuitem" disabled={!isTask || isBlank(r) || r.depth >= MAX_DEPTH} title={r.depth >= MAX_DEPTH ? "Tasks nest at most three levels" : undefined} onClick={() => { setMenu(null); addSubtask(r); }}>Add Subtask <span className="muted small">Ctrl/Cmd+Shift+Enter</span></button>}
              <hr />
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("blocker")}>Add Dependency (Waiting On)…</button>
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("blocks")}>Holds Up Another Task…</button>
              <button role="menuitem" disabled={!!why} title={why} onClick={() => go("link")}>Link to Another Place…</button>
              {p.canStructure && !isBlank(r) && <><hr /><button role="menuitem" className="danger" onClick={() => {
                setMenu(null); const { r0, r1 } = range(); const i = view.indexOf(r);
                deleteRows(i >= r0 && i <= r1 ? undefined : [r]);
              }}>{(() => { const { r0, r1 } = range(); const i = view.indexOf(r); const n = i >= r0 && i <= r1 ? view.slice(r0, r1 + 1).filter((x) => !isBlank(x)).length : 1; return n > 1 ? `Delete ${n} Rows` : "Delete Row"; })()} <span className="muted small">Shift+Delete</span></button></>}
            </>);
          })()}
        </div>
      )}
      {rel && (
        <RelationDialog taskId={rel.row.id} taskLabel={rel.row.ref ?? "this task"} mode={rel.mode} autoDefault={p.autoDefault}
          places={placesFor(rel.row)} onClose={() => { setRel(null); box.current?.focus(); }}
          onDone={(n) => setMsg({ text: n ?? (rel.mode === "link" ? "Linked. The task now also shows in that place." : "Dependency added.") })} />
      )}
      {shown && comboAt && (
        <ul className="sg-combo" role="listbox" style={{ top: comboAt.top, left: comboAt.left, minWidth: comboAt.width }}>
          {shown.length ? shown.map((x, k) => (
            <li key={x.value} role="option" aria-selected={k === pick.hi} className={k === pick.hi ? "on" : undefined}
              title={x.tip} onMouseDown={(e) => { e.preventDefault(); choose(withPrefix(x.value)); }} onMouseEnter={() => setPick((q) => ({ ...q, hi: k, moved: true }))}>{x.label}</li>
          )) : <li className="muted">{editCol?.key === "milestone" && !allPicks?.length ? "No milestones for this module yet (Program Setup › Milestones)." : "No match. Enter keeps what you typed."}</li>}
        </ul>)}
      {paneId && (
        <TaskPane id={paneId} row={rows.find((x) => x.id === paneId)} stamp={saveStamp} customFields={p.customFields}
          canEdit={(k) => { const x = rows.find((y) => y.id === paneId); return !!x && editable(x, k); }}
          picks={(k) => { const x = rows.find((y) => y.id === paneId); return x ? picksFor(x, k) : null; }}
          onEdit={(k, t) => paneEdit(paneId, k, t)} onEditRow={paneEdit} canSubtask={p.canStructure}
          subtasks={rows.filter((x) => x.parentId === paneId)} saved={(id) => !created.has(id)}
          onAddSubtask={(t) => { const x = rows.find((y) => y.id === paneId); return x ? addSubtask(x, t) : "Task not found."; }} onOpen={(id) => setPane({ id, follow: false })} onClose={() => { setPane(null); box.current?.focus(); }} />)}
      <div className="tg-bar tg-foot">
        <Link className="btn sm" href={`/programs/${p.code}`}>← Back to Program</Link>
        <span className="small muted" role="status">{status}</span>
        <span className="grow" />
        {importLinks}
        <button className="btn sm" onClick={discard} disabled={!pending || saving}>Discard</button>
        <button className="btn primary sm" onClick={clickSave} disabled={saving}>{saving ? "Saving…" : `Save${pending ? ` (${pending})` : ""}`}</button>
        <Link className="btn sm" href={`/programs/${p.code}/timeline`}>Next: Timeline →</Link>
      </div>
    </div>
  );
}

const isBlank = (r: { id: string }) => r.id.startsWith(BLANK);
/** Owner cells may name several people ("Umar / Sugandha"): any of them counts. */
const mine = (owner: string | null, me: string) => splitOwners(owner).some((n) => n.toLowerCase() === me.toLowerCase());
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
function merge(ps: { id: string; patch: LPatch }[]) {
  const m = new Map<string, LPatch>();
  for (const x of ps) m.set(x.id, { ...m.get(x.id), ...x.patch });
  return [...m].map(([id, patch]) => ({ id, patch }));
}
function defaultViewName(c: ViewConfig, streams: Stream[]) {
  const m = streams.flatMap((s) => s.modules).find((x) => x.id === c.moduleId);
  const s = streams.find((x) => x.id === c.streamId);
  return m ? `${m.code} Tasks` : s ? s.name : "My View";
}
export type { GridStatus };
