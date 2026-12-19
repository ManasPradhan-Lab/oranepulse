// Task grid (M1): one master task sheet per program; module/stream "sheets" are views of it (Manas 18 Dec).
// Pure helpers shared by the client grid and the server save action: columns, cell parsing, TSV, tree order.
import { isoDate, parseDateInput, shortDate } from "./dates";
import { splitOwners } from "./assignees";

export type GridStatus = "NOT_STARTED" | "IN_PROGRESS" | "ON_HOLD" | "COMPLETE";
/** Custom field columns: cf1..cf10, labels per program (CustomField). Values are text; dates are ISO yyyy-mm-dd. */
export type CfKey = `cf${number}`;
export type CfType = "text" | "number" | "date";
export const CF_SLOTS = 10;
export const cfKey = (slot: number) => `cf${slot}` as CfKey;
export const isCf = (k: string): k is CfKey => /^cf\d+$/.test(k);

export type GridRow = {
  id: string; ref: string | null; kind: "SECTION" | "TASK"; parentId: string | null; depth: number;
  streamId: string; moduleId: string; moduleCode: string; title: string;
  owner: string | null; ownerId: string | null; milestone: string | null;
  plannedStart: string | null; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null; // ISO yyyy-mm-dd
  pct: number; status: GridStatus; gaps: string; sortOrder: number;
  frd?: string | null; frdTitle?: string | null; gapTitle?: string | null; // FRD and Gap columns (Manas 19 Dec)
  detail?: string | null; // Description (Manas 19 Dec: a column you can show when needed; also in the task pane)
  waiting?: number; // open blockers (tasks not complete + open customer dependencies)
  linkedTo?: string[]; // other module ids this task is also shown in (TaskLink)
} & { [k: CfKey]: string | null | undefined };
export type ColKey = "ref" | "title" | "module" | "owner" | "milestone" | "plannedStart" | "plannedEnd" | "actualStart" | "actualEnd" | "pct" | "status" | "gaps" | "frd" | "frdTitle" | "gapTitle" | "detail" | CfKey;
export type Col = { key: ColKey; label: string; width: number; edit: boolean; sectionEdit?: boolean; type?: CfType };
/** Columns hidden until switched on in Columns (a view's own hidden list replaces this). */
export const DEFAULT_HIDDEN: ColKey[] = ["frdTitle", "gapTitle", "detail"];

/** Grid columns for a program's custom fields, after the standard ones. */
export const customCols = (fields: { slot: number; label: string; type: string }[]): Col[] =>
  fields.map((f) => ({ key: cfKey(f.slot), label: f.label, width: f.type === "date" ? 104 : f.type === "number" ? 80 : 140, edit: true, type: (["number", "date"].includes(f.type) ? f.type : "text") as CfType }));

export const COLS: Col[] = [
  { key: "ref", label: "Ref", width: 120, edit: false },
  { key: "title", label: "Task", width: 380, edit: true, sectionEdit: true },
  { key: "module", label: "Module", width: 72, edit: false },
  { key: "owner", label: "Owner", width: 150, edit: true },
  { key: "milestone", label: "MS", width: 52, edit: true },
  { key: "plannedStart", label: "Planned Start", width: 84, edit: true },
  { key: "plannedEnd", label: "Planned End", width: 84, edit: true },
  { key: "actualStart", label: "Actual Start", width: 84, edit: true },
  { key: "actualEnd", label: "Actual End", width: 84, edit: true },
  { key: "pct", label: "%", width: 56, edit: true },
  { key: "status", label: "Status", width: 110, edit: true },
  { key: "frd", label: "FRD", width: 120, edit: true },
  { key: "gaps", label: "Gap ID", width: 170, edit: true },
  { key: "frdTitle", label: "FRD Document Title", width: 220, edit: false },
  { key: "gapTitle", label: "Gap ID Title", width: 260, edit: false },
  { key: "detail", label: "Description", width: 300, edit: true },
];
export const DATE_COLS: ColKey[] = ["plannedStart", "plannedEnd", "actualStart", "actualEnd"];
export const MAX_DEPTH = 2; // three levels: 0, 1, 2

export const STATUS_LABEL: Record<GridStatus, string> = { NOT_STARTED: "Not Started", IN_PROGRESS: "In Progress", ON_HOLD: "On Hold", COMPLETE: "Complete" };

export function parseStatus(s: string): GridStatus | null {
  const k = s.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!k) return null;
  if (["notstarted", "ns", "new", "open", "todo", "planned"].includes(k)) return "NOT_STARTED";
  if (["inprogress", "ip", "wip", "started", "ongoing", "progress"].includes(k)) return "IN_PROGRESS";
  if (["onhold", "hold", "oh", "blocked", "paused"].includes(k)) return "ON_HOLD";
  if (["complete", "completed", "done", "closed", "c", "d"].includes(k)) return "COMPLETE";
  return null;
}

/** Display text of a cell (also what Copy puts on the clipboard). */
export function cellText(r: GridRow, k: ColKey): string {
  switch (k) {
    case "module": return r.moduleCode;
    case "pct": return r.kind === "SECTION" ? "" : `${Math.round(r.pct * 100)}`;
    case "status": return r.kind === "SECTION" ? "" : STATUS_LABEL[r.status];
    case "plannedStart": case "plannedEnd": case "actualStart": case "actualEnd": {
      const v = r[k]; return v ? shortDate(v) : "";
    }
    default: {
      const v = (r[k] as string | null | undefined) ?? "";
      return isCf(k) && /^\d{4}-\d{2}-\d{2}$/.test(v) ? shortDate(v) : v;
    }
  }
}

export type Patch = Partial<Pick<GridRow, "title" | "owner" | "milestone" | "plannedStart" | "plannedEnd" | "actualStart" | "actualEnd" | "pct" | "status" | "frd" | "gaps" | "frdTitle" | "gapTitle" | "detail">> & { [k: CfKey]: string | null | undefined };

/** Checks one custom field value (client and server). Returns the stored text, or an error. */
export function parseCustom(type: string | undefined, text: string, today = new Date()): { value: string | null } | { error: string } {
  const t = text.trim();
  if (!t) return { value: null };
  if (type === "date") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { value: t };
    const d = parseDateInput(t, today);
    return d ? { value: isoDate(d) } : { error: `"${t}" is not a date. Type DDMM, e.g. 1812.` };
  }
  if (type === "number") {
    const n = Number(t.replace(/,/g, ""));
    return Number.isFinite(n) ? { value: String(n) } : { error: `"${t}" is not a number.` };
  }
  return { value: t.slice(0, 500) };
}

/** Parses typed or pasted text for one cell. Returns the patch, or an error message. Empty text clears the cell. */
export function parseCell(k: ColKey, text: string, today = new Date(), cfType?: CfType): { patch: Patch } | { error: string } {
  const t = text.trim();
  if (isCf(k)) { const r = parseCustom(cfType, text, today); return "error" in r ? r : { patch: { [k]: r.value } as Patch }; }
  switch (k) {
    case "title": return t ? { patch: { title: t.slice(0, 500) } } : { error: "Task name cannot be empty." };
    case "detail": return { patch: { detail: t ? t.slice(0, 20000) : null } };
    case "owner": return { patch: { owner: t || null } };
    case "milestone": return { patch: { milestone: t ? t.toUpperCase() : null } };
    case "plannedStart": case "plannedEnd": case "actualStart": case "actualEnd": {
      if (!t) return { patch: { [k]: null } };
      const d = parseDateInput(t, today);
      return d ? { patch: { [k]: isoDate(d) } } : { error: `"${t}" is not a date. Type DDMM, e.g. 1812.` };
    }
    case "pct": {
      if (!t) return { patch: { pct: 0 } };
      const n = Number(t.replace("%", ""));
      if (!Number.isFinite(n) || n < 0 || n > 100) return { error: "% must be 0 to 100." };
      return { patch: { pct: n / 100 } };
    }
    case "status": {
      if (!t) return { patch: { status: "NOT_STARTED" } };
      const s = parseStatus(t);
      return s ? { patch: { status: s } } : { error: `"${t}" is not a status (Not Started, In Progress, On Hold, Complete).` };
    }
    default: return { error: "This column cannot be edited." };
  }
}

/** Keeps % and status consistent, like the task form: 100% = Complete; Complete = 100%; % > 0 starts a task. */
export function normalize(r: GridRow, changed: Patch, today: string): Patch {
  const out: Patch = { ...changed };
  let pct = changed.pct ?? r.pct;
  let status: GridStatus = changed.status ?? r.status;
  if (changed.status === "COMPLETE") pct = 1;
  else if (changed.status && changed.pct == null && r.pct >= 1) pct = 0.9;
  if (pct >= 1) status = "COMPLETE";
  else if (pct > 0 && status === "NOT_STARTED") status = "IN_PROGRESS";
  else if (status === "COMPLETE" && pct < 1) status = "IN_PROGRESS";
  if (pct !== r.pct) out.pct = pct;
  if (status !== r.status) out.status = status;
  if (status === "COMPLETE" && !r.actualEnd && changed.actualEnd === undefined) out.actualEnd = today;
  if (status !== "NOT_STARTED" && !r.actualStart && changed.actualStart === undefined) out.actualStart = r.plannedStart && r.plannedStart < today ? r.plannedStart : today;
  return out;
}

/** Problems a row would have after a change (shown before saving, checked again on the server). */
export function rowErrors(r: Pick<GridRow, "plannedStart" | "plannedEnd" | "actualStart" | "actualEnd">): string[] {
  const e: string[] = [];
  if (r.plannedStart && r.plannedEnd && r.plannedEnd < r.plannedStart) e.push("Planned End is before Planned Start.");
  if (r.actualStart && r.actualEnd && r.actualEnd < r.actualStart) e.push("Actual End is before Actual Start.");
  return e;
}

/** Tab-separated text as Excel puts it on the clipboard (quoted cells may hold tabs and newlines). */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"' && cell === "") q = true;
    else if (c === "\t") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}
export const toTsv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join("\t")).join("\n");

/** Rows in sheet order: by module order, then depth-first by sortOrder within each module, children under parents. */
export function treeOrder<T extends { id: string; parentId: string | null; moduleId: string; sortOrder: number }>(rows: T[], moduleOrder: string[]): T[] {
  const kids = new Map<string | null, T[]>();
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) {
    const p = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    const key = p ?? `root:${r.moduleId}`;
    (kids.get(key) ?? kids.set(key, []).get(key)!).push(r);
  }
  for (const l of kids.values()) l.sort((a, b) => a.sortOrder - b.sortOrder);
  const out: T[] = [];
  const walk = (key: string) => { for (const r of kids.get(key) ?? []) { out.push(r); walk(r.id); } };
  for (const m of moduleOrder) walk(`root:${m}`);
  return out;
}

/** The rows a view shows: its filters, then an optional sort (a sorted view is a flat list of tasks; blanks last).
 *  Shared by the grid and the Excel export so the file matches the screen. */
export type ViewFilter = { streamId?: string; moduleId?: string; status?: string; owner?: string; q?: string; sort?: { col: string; dir: "asc" | "desc" } | null };
export function viewRows(rows: GridRow[], cfg: ViewFilter, asOf: string, userName: string): GridRow[] {
  const q = cfg.q?.trim().toLowerCase();
  const mine = (owner: string | null) => splitOwners(owner).some((n) => n.toLowerCase() === userName.toLowerCase());
  let out = rows.filter((r) =>
    (!cfg.streamId || r.streamId === cfg.streamId) && (!cfg.moduleId || r.moduleId === cfg.moduleId || !!r.linkedTo?.includes(cfg.moduleId)) &&
    (!cfg.status || (cfg.status === "LATE" ? r.kind === "TASK" && r.pct < 1 && !!r.plannedEnd && r.plannedEnd < asOf : r.status === cfg.status && r.kind === "TASK")) &&
    (!cfg.owner || (cfg.owner === "__me" ? mine(r.owner) : splitOwners(r.owner).includes(cfg.owner))) &&
    (!q || `${r.ref ?? ""} ${r.title} ${r.owner ?? ""} ${r.gaps}`.toLowerCase().includes(q)));
  if (cfg.sort) {
    const { col, dir } = cfg.sort;
    const k = (r: GridRow) => (col === "pct" ? r.pct : col === "module" ? r.moduleCode : (r[col as keyof GridRow] as string | null) ?? null);
    out = out.filter((r) => r.kind === "TASK").sort((a, b) => {
      const x = k(a), y = k(b);
      if (x === null || x === "") return y === null || y === "" ? 0 : 1;
      if (y === null || y === "") return -1;
      const c = x < y ? -1 : x > y ? 1 : 0; return dir === "asc" ? c : -c;
    });
  }
  return out;
}

// ---- picking from lists in the grid (Manas 19 Dec: dropdowns you can type into)
export type GridMilestone = { id: string; code: string; name: string; due: string | null; streamId: string | null; moduleId?: string | null };
/** Milestones a task row may use: program-wide ones, its stream's, and its module's own. */
export const milestonesFor = (all: GridMilestone[], r: Pick<GridRow, "streamId" | "moduleId">) =>
  all.filter((m) => (!m.streamId || m.streamId === r.streamId) && (!m.moduleId || m.moduleId === r.moduleId));
/** "M1 · Blueprint" or "m1" -> "M1": the code before the " · " a pick list shows. */
export const codeOf = (text: string) => text.split("·")[0].trim().toUpperCase();
/** A row added in the grid that nothing has been typed into yet (dropped at save instead of failing it). */
export const isBlankRow = (r: GridRow) =>
  r.kind === "TASK" && !r.title.trim() && !r.owner && !r.milestone && !r.plannedStart && !r.plannedEnd && !r.actualStart && !r.actualEnd && !r.pct;
/** Filters pick-list items by what was typed (any part of the label, case ignored); starts-with matches first. */
export function filterPicks<T extends { label: string }>(items: T[], typed: string): T[] {
  const q = typed.trim().toLowerCase();
  if (!q) return items;
  const hit = items.filter((x) => x.label.toLowerCase().includes(q));
  const rank = (x: T) => { const l = x.label.toLowerCase(); return l === q || codeOf(l).toLowerCase() === q ? 0 : l.startsWith(q) ? 1 : 2; };
  return hit.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([x]) => x);
}

type TreeRow = Pick<GridRow, "id" | "parentId" | "depth" | "kind" | "moduleId">;

/** Depth from the parent chain: sections are level-less (their tasks start at 0), a task's subtask is one deeper. */
export function recomputeDepths<T extends TreeRow>(rows: T[], changed = new Set<string>()): { rows: T[]; changed: Set<string>; tooDeep: T[] } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const memo = new Map<string, number>();
  const depthOf = (r: T, guard = 0): number => {
    if (memo.has(r.id)) return memo.get(r.id)!;
    const p = r.parentId ? byId.get(r.parentId) : undefined;
    const d = r.kind === "SECTION" || !p || guard > 10 ? 0 : p.kind === "SECTION" ? 0 : depthOf(p, guard + 1) + 1;
    memo.set(r.id, d); return d;
  };
  const tooDeep: T[] = [];
  const out = rows.map((r) => { const d = depthOf(r); if (d > MAX_DEPTH) tooDeep.push(r); if (d === r.depth) return r; changed.add(r.id); return { ...r, depth: d }; });
  return { rows: out, changed, tooDeep };
}

/** Removes rows; what was under them moves up to the nearest kept ancestor (Excel-like: deleting a row keeps the rows
 *  below it), with depths recomputed down the tree. Returns the kept rows and the ids whose parent or depth changed. */
export function removeRows<T extends TreeRow>(rows: T[], ids: Set<string>): { rows: T[]; changed: Set<string> } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const keptParent = (pid: string | null): string | null => { let p = pid; while (p && ids.has(p)) p = byId.get(p)?.parentId ?? null; return p; };
  const changed = new Set<string>();
  const kept = rows.filter((r) => !ids.has(r.id)).map((r) => { const pid = keptParent(r.parentId); if (pid === r.parentId) return r; changed.add(r.id); return { ...r, parentId: pid }; });
  return recomputeDepths(kept, changed);
}

/**
 * Indent (+1) or outdent (-1) one row, Manas 19 Dec: Section ⇄ Task ⇄ Subtask.
 * Indent: a section becomes a task under the section above it (its tasks become its subtasks); a task becomes a
 * subtask of the task above it at the same level. Outdent: a subtask moves up a level; a top-level task becomes a
 * section (its subtasks become the section's tasks). Rows under the moved row move with it.
 */
export function relevel<T extends TreeRow>(rows: T[], id: string, dir: 1 | -1): { rows: T[]; changed: Set<string> } | { error: string } {
  const idx = rows.findIndex((r) => r.id === id); const r = rows[idx];
  if (!r) return { error: "Select a row first." };
  const byId = new Map(rows.map((x) => [x.id, x]));
  let next: T;
  if (dir === 1) {
    if (r.kind === "SECTION") {
      let i = idx - 1; while (i >= 0 && rows[i].moduleId === r.moduleId && rows[i].kind !== "SECTION") i--;
      const sec = i >= 0 && rows[i].moduleId === r.moduleId ? rows[i] : null;
      next = { ...r, kind: "TASK", parentId: sec?.id ?? null };
    } else {
      let i = idx - 1; while (i >= 0 && rows[i].moduleId === r.moduleId && rows[i].kind === "TASK" && rows[i].depth > r.depth) i--;
      const parent = rows[i];
      if (!parent || parent.kind !== "TASK" || parent.moduleId !== r.moduleId || parent.depth !== r.depth) return { error: "There is no task above at the same level to indent under." };
      next = { ...r, parentId: parent.id };
    }
  } else {
    if (r.kind === "SECTION") return { error: "A section is already the top level." };
    const parent = r.parentId ? byId.get(r.parentId) : undefined;
    if (parent && parent.kind === "TASK") next = { ...r, parentId: parent.parentId };
    else next = { ...r, kind: "SECTION", parentId: null }; // a top-level task becomes a section
  }
  const changed = new Set([id]);
  let work = rows.map((x) => (x.id === id ? next : x));
  if (r.kind !== "SECTION" && next.kind === "SECTION") {
    // the tasks after it in its old group now sit under the new section, up to the next section
    const adopt = new Set<string>();
    for (let i = idx + 1; i < rows.length && rows[i].moduleId === r.moduleId && rows[i].kind !== "SECTION"; i++) if (rows[i].parentId === r.parentId) adopt.add(rows[i].id);
    work = work.map((x) => (adopt.has(x.id) ? (changed.add(x.id), { ...x, parentId: id }) : x));
  }
  const res = recomputeDepths(work, changed);
  if (res.tooDeep.length) return { error: `Tasks nest at most three levels; "${String((res.tooDeep[0] as unknown as { title?: string }).title ?? "a subtask").slice(0, 40)}" would go deeper.` };
  return { rows: res.rows, changed: res.changed };
}

/** Section dates and % come from its tasks (Manas 19 Dec): Planned/Actual Start = earliest, End = latest
 *  (Actual End only once every task is complete), % = duration-weighted over the tasks with no subtasks. */
export type Rollup = { plannedStart: string | null; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null; pct: number; count: number };
export function sectionRollup(rows: Pick<GridRow, "id" | "parentId" | "kind" | "plannedStart" | "plannedEnd" | "actualStart" | "actualEnd" | "pct">[]): Map<string, Rollup> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hasKids = new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x));
  const out = new Map<string, Rollup & { w: number; done: number }>();
  const min = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);
  const max = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
  for (const t of rows) {
    if (t.kind === "SECTION") continue;
    let p = t.parentId ? byId.get(t.parentId) : undefined; let g = 0;
    while (p && p.kind !== "SECTION" && g++ < 10) p = p.parentId ? byId.get(p.parentId) : undefined;
    if (!p || p.kind !== "SECTION") continue;
    const s = out.get(p.id) ?? { plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, count: 0, w: 0, done: 0 };
    s.plannedStart = min(s.plannedStart, t.plannedStart); s.plannedEnd = max(s.plannedEnd, t.plannedEnd);
    s.actualStart = min(s.actualStart, t.actualStart); s.actualEnd = max(s.actualEnd, t.actualEnd);
    if (!hasKids.has(t.id)) {
      const w = t.plannedStart && t.plannedEnd ? Math.max(1, (Date.parse(t.plannedEnd) - Date.parse(t.plannedStart)) / 864e5) : 1;
      s.w += w; s.pct += w * t.pct; s.count++; if (t.pct >= 1) s.done++;
    }
    out.set(p.id, s);
  }
  return new Map([...out].map(([id, s]) => [id, { plannedStart: s.plannedStart, plannedEnd: s.plannedEnd, actualStart: s.actualStart, actualEnd: s.done === s.count ? s.actualEnd : null, pct: s.w ? s.pct / s.w : 0, count: s.count }]));
}

/** "G-01, g-02 · title" -> ["G-01", "G-02"]: the codes in a Gap ID cell (comma or semicolon separated). */
export const gapCodes = (text: string) => [...new Set(text.split(/[,;]/).map((x) => codeOf(x)).filter(Boolean))];
