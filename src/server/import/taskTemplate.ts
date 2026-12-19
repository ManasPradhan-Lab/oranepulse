// The Pulse task template: one "Tasks" sheet, one row per task, for any program (Manas's rule: every import offers a
// downloadable template). Parsed into the same ParsedProgram as the EEP workbook, so both share writeProgram().
import ExcelJS from "exceljs";
import { formatDate, parseDateInput, isoDate } from "@/lib/dates";
import { parseYesNo } from "@/lib/people";
import type { ParsedProgram, TaskStatus } from "./eepWorkbook";
import { type Cell, d, num, s, sheetRows } from "./xlsx";
import { addProgramSheet, PROGRAM_FIELDS, RESOURCE_SHEET, setupSheet, setupValues, TEAM_SHEET, type Val } from "./masterSheetDefs";
import { headerMap, tidy, type SetupKind } from "@/lib/setupColumns";

// Required columns carry " *" in the header (Manas, 19 Dec). The parser ignores the star, so old files still import.
export const TEMPLATE_COLUMNS = [
  ["Row ID", "Optional. Keep it when you re-import, so the same row is updated instead of added. Blank = the row number."],
  ["Stream", "Workstream name, e.g. SAP Stabilisation. Blank = Main."],
  ["Module Code *", "Required. Short code, e.g. PS, MM, FIN. Listed on the Modules sheet, or created here."],
  ["Module Name", "Optional. Full name, e.g. Project System."],
  ["Section", "Optional. Rows with the same section are grouped under it."],
  ["Task *", "Required. What has to be done."],
  ["Detail", "Optional. More text."],
  ["Owner", "Optional. Name of the person responsible. Two people: \"A / B\" (the first is the lead)."],
  ["Milestone", "Optional. M1, M2 ... as on the Milestones sheet (created if missing)."],
  ["Planned Start", "Date. Excel date, or typed like 1812 (18 Dec this year), 18/12/2026, 18 Dec 2026."],
  ["Planned End", "Date, as above."],
  ["Actual Start", "Date, as above."],
  ["Actual End", "Date, as above."],
  ["% Complete", "0 to 100 (or 0.0 to 1.0)."],
  ["Status", "Not Started, In Progress, On Hold or Complete. Blank = from % Complete."],
  ["Gap IDs", "Optional. Requirement codes, comma separated, e.g. FG-PS-001, FG-PS-004."],
] as const;
/** Extra Tasks columns of the whole-programme export (Download Whole Programme). The parser knows them, so they never
 *  become custom fields; a plain template upload simply doesn't have them. */
export const EXPORT_COLUMNS = [
  ["Pulse ID", "Pulse's own ID of the row. Don't change it: re-uploading updates the row with this ID. Leave it blank on rows you add."],
  ["Ref", "Task reference, e.g. 2001-TSK-0042 (for reading; set by Pulse)."],
  ["Parent ID", "Pulse ID of the row this one sits under (a section or a parent task). Blank = top level, or the Section column."],
  ["Type", "Task or Section. Only for new rows: an existing row keeps its type."],
] as const;
/** Master setup sheets (optional): fill them once to set up a program before or with its tasks. Streams, Modules and
 *  Milestones have the Setup grids' columns (src/lib/setupColumns.ts); the Program sheet is Field | Value. */
export const MASTER_SHEETS = {
  Streams: setupSheet("streams"),
  Modules: setupSheet("modules"),
  Milestones: setupSheet("milestones"),
  Team: TEAM_SHEET,
  Resources: RESOURCE_SHEET,
};
const header = (h: string) => h.replace(/\s*\*\s*$/, "").trim().toLowerCase();

const CUSTOM_NOTE = "Custom field of this program. Any extra column after Gap IDs becomes a custom field with that label (up to 10 per program).";

const STATUS: Record<string, TaskStatus> = { "not started": "NOT_STARTED", "in progress": "IN_PROGRESS", "on hold": "ON_HOLD", complete: "COMPLETE", completed: "COMPLETE", done: "COMPLETE" };
/** Short stable hash (FNV-1a, base 36) for keys of rows added to an export. */
const hash = (x: string) => { let h = 0x811c9dc5; for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };
const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x";

/** The downloadable master template: Program, Streams, Modules, Milestones, Team and Resources sheets (filled with the
 *  program's setup when given), the Tasks sheet with the exact columns and one example row, and a Notes sheet. */
export type MasterPrefill = {
  program?: Record<string, Val> | null;
  money?: boolean;
  Streams?: Record<string, unknown>[];
  Modules?: Record<string, unknown>[];
  Milestones?: Record<string, unknown>[];
  Team?: Record<string, Val>[];
  Resources?: Record<string, Val>[];
};
const SETUP_KIND: Record<string, SetupKind> = { Streams: "streams", Modules: "modules", Milestones: "milestones" };

export async function buildTemplate(customLabels: string[] = [], master?: MasterPrefill) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  addProgramSheet(wb, master?.program ?? null, master?.money ?? true);
  // Master sheets start empty for a new program, or hold the program's current setup so it can be edited and re-imported.
  for (const [name, cols] of Object.entries(MASTER_SHEETS) as [keyof typeof MASTER_SHEETS, [string, string][]][]) {
    const sh = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sh.columns = cols.map(([h]) => ({ header: h, key: h, width: Math.max(14, h.length + 6) }));
    styleHeader(sh);
    const kind = SETUP_KIND[name];
    for (const r of master?.[name] ?? []) sh.addRow(kind ? setupValues(kind, r as Record<string, unknown>) : cols.map(([h]) => (r as Record<string, Val>)[h] ?? null));
    cols.forEach(([h], i) => { if (/Start|End|Date|Joined/.test(h)) sh.getColumn(i + 1).numFmt = "dd mmm yyyy"; });
  }
  const ws = wb.addWorksheet("Tasks", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [...TEMPLATE_COLUMNS.map(([h]) => h), ...customLabels].map((h) => ({ header: h, key: h, width: Math.max(12, h.length + 4) }));
  styleHeader(ws);
  ws.addRow(["", "SAP Stabilisation", "PS", "Project System", "A. Requirements and Design", "Budget approval workflow design", "CJ30 > CJ32 approval steps",
    "Ishaan Bhat", "M1", new Date(Date.UTC(2027, 0, 4)), new Date(Date.UTC(2027, 0, 22)), null, null, 0, "Not Started", "FG-PS-001"]);
  for (const c of [10, 11, 12, 13]) ws.getColumn(c).numFmt = "dd mmm yyyy";
  const notes = wb.addWorksheet("Notes");
  notes.columns = [{ header: "Column", key: "c", width: 18 }, { header: "What to put in it", key: "n", width: 90 }];
  notes.getRow(1).font = { bold: true };
  notes.addRow(["Columns marked *", "Required. Rows missing one are skipped and counted in the preview."]);
  notes.addRow([]);
  notes.addRow(["TASKS SHEET", ""]);
  for (const [c, n] of TEMPLATE_COLUMNS) notes.addRow([c, n]);
  for (const c of customLabels) notes.addRow([c, CUSTOM_NOTE]);
  if (!customLabels.length) notes.addRow(["(your columns)", CUSTOM_NOTE]);
  notes.addRow([]);
  notes.addRow(["PROGRAM SHEET", "Optional. One field per row: name, customer, dates, currency and the financials (contract value, payment model and terms)."]);
  for (const f of PROGRAM_FIELDS) notes.addRow([f.label, f.note]);
  for (const [name, cols] of Object.entries(MASTER_SHEETS)) {
    notes.addRow([]);
    notes.addRow([`${name.toUpperCase()} SHEET`, name === "Team" ? "Optional. Adds existing users to the program with a role." : name === "Resources" ? "Optional. People on the program: new ones are added, existing ones (same email or Employee ID) keep their details and get this program's allocation." : "Optional. Master setup, same columns as Program Setup's grids: fill it once; you can import it with no tasks."]);
    for (const [c, n] of cols) notes.addRow([c, n]);
  }
  notes.eachRow((r) => { if (/SHEET$/.test(String(r.getCell(1).value ?? ""))) r.font = { bold: true }; });
  notes.addRow([]);
  notes.addRow(["Re-import", "Upload the same file again after changes: rows are matched by Row ID (or row number) and updated; new rows are added with new reference numbers."]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Bold header; required columns (" *") get a red star colour and a light fill. */
export function styleHeader(ws: ExcelJS.Worksheet) {
  const row = ws.getRow(1);
  row.font = { bold: true };
  row.eachCell((c) => {
    if (/\*\s*$/.test(String(c.value ?? ""))) {
      c.font = { bold: true, color: { argb: "FFAE2A19" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFEBE6" } };
    }
  });
}

function date(v: Cell, issue: (k: string) => void) {
  if (v === null || v === "") return null;
  const asDate = d(v);
  if (asDate) return asDate;
  const parsed = parseDateInput(String(v));
  if (!parsed) { issue(`date not understood: "${String(v).slice(0, 20)}"`); return null; }
  return isoDate(parsed);
}

export function parseTaskTemplate(wb: ExcelJS.Workbook, source = "tasks.xlsx"): ParsedProgram {
  const ws = wb.getWorksheet("Tasks") ?? wb.worksheets[0];
  if (!ws) throw new Error("The file has no sheets.");
  const rows = sheetRows(ws);
  const h = (rows[0] ?? []).map((c) => header(s(c) ?? ""));
  const col = (name: string) => h.indexOf(header(name));
  if (col("Task") < 0 || col("Module Code") < 0) throw new Error('This is not the Pulse task template: the first row needs "Module Code" and "Task" columns. Download the template and copy your rows into it.');
  const issues: Record<string, number> = {};
  const issue = (k: string) => { issues[k] = (issues[k] ?? 0) + 1; };
  const v = (r: Cell[], name: string) => { const i = col(name); return i >= 0 ? r[i] ?? null : null; };
  // Extra columns = custom fields, by label (writeProgram matches them to the program's slots).
  const known = new Set([...TEMPLATE_COLUMNS, ...EXPORT_COLUMNS].map(([c]) => header(c)));
  const extra = (rows[0] ?? []).map((c, i) => ({ i, label: (s(c) ?? "").replace(/\s*\*\s*$/, "").trim() })).filter((x) => x.label && !known.has(header(x.label))).slice(0, 10);

  const out: ParsedProgram = {
    source, origin: "TEMPLATE", reportDate: null, ragGreen: -0.05, ragAmber: -0.15, streams: [], modules: [], milestones: [],
    customFields: extra.map((x, k) => ({ slot: k + 1, label: x.label.slice(0, 40), type: /date|eta/i.test(x.label) ? "date" : "text" })), gaps: [], tasks: [],
    dependencies: [], risks: [], openItems: [], deliverables: [], scopeItems: [], resources: [], lifecycle: null, issues,
  };
  const streamKey = (name: string) => {
    let st = out.streams.find((x) => x.name === name);
    if (!st) {
      // Keys are cut to 12 characters, so "SAP Stabilisation" and "SAP Stabilisation 2" would share one: number the later.
      const base = safe(name).toUpperCase().slice(0, 12);
      let key = base;
      for (let n = 2; out.streams.some((x) => x.key === key); n++) key = `${base}-${n}`;
      st = { key, name, weightPct: 0 }; out.streams.push(st);
    }
    return st.key;
  };
  readMaster(wb, out, streamKey, issue);
  const fixedStreams = new Map(out.streams.map((x) => [x.key, x.weightPct]));
  const fixedModules = new Map(out.modules.map((m) => [m.code, m.weightPct]));
  const seen = new Set<string>();
  // Whole-programme export: rows carry a Pulse ID (update that task), Parent ID and Type. Rows added in Excel have none.
  const exported = col("Pulse ID") >= 0;
  type Row = ParsedProgram["tasks"][number];
  const pending: { t: Row; parentPulseId: string | null; section: string | null; streamKey: string }[] = [];
  const byPulseId = new Map<string, Row>();
  const problems: NonNullable<ParsedProgram["problems"]> = (out.problems = []);
  rows.slice(1).forEach((r, i) => {
    const bad = (column: string, value: unknown, message: string, level: "error" | "warning" = "error") =>
      problems.push({ sheet: ws.name, row: i + 2, column, value: value == null ? "" : String(value instanceof Date ? isoDate(value) : value).slice(0, 80), message, level });
    const title = s(v(r, "Task"));
    const mc = s(v(r, "Module Code"))?.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
    if (!title && !mc) return;
    if (!title || !mc) { issue("row without Module Code or Task: skipped"); bad(!title ? "Task" : "Module Code", "", "required: the row has no " + (!title ? "Task" : "Module Code")); return; }
    const pulseId = s(v(r, "Pulse ID"));
    if (pulseId && byPulseId.has(pulseId)) { issue("same Pulse ID twice: later row skipped (copy rows without their Pulse ID)"); bad("Pulse ID", pulseId, "the same Pulse ID is on an earlier row: clear it on a copied row"); return; }
    const typeText = s(v(r, "Type"));
    if (typeText && !/^(section|task)$/i.test(typeText)) bad("Type", typeText, "Type must be Task or Section");
    const isSection = /^section$/i.test(s(v(r, "Type")) ?? "");
    // Blank Stream: the module's stream when the module is already known, else Main.
    const sk = streamKey(s(v(r, "Stream")) ?? out.streams.find((x) => x.key === out.modules.find((m) => m.code === mc)?.streamKey)?.name ?? "Main");
    if (!out.modules.some((m) => m.code === mc)) out.modules.push({ code: mc, name: s(v(r, "Module Name")) ?? mc, streamKey: sk, sourceSheet: ws.name, weightPct: 0 });
    const ms = isSection ? null : s(v(r, "Milestone"))?.toUpperCase() ?? null;
    if (ms && !out.milestones.some((m) => (m.streamKey === sk || m.streamKey === null) && m.code === ms)) out.milestones.push({ streamKey: sk, code: ms, name: ms, due: null });
    const pctCell = v(r, "% Complete");
    let pct = num(pctCell) ?? 0;
    if (pctCell !== null && pctCell !== "" && num(pctCell) === null) bad("% Complete", pctCell, "not a number");
    if (pct < 0 || pct > 100) bad("% Complete", pctCell, "must be between 0% and 100%");
    if (pct > 1) pct = pct / 100;
    pct = Math.max(0, Math.min(1, pct));
    const raw = isSection ? null : s(v(r, "Status"));
    let status: TaskStatus = raw ? STATUS[raw.toLowerCase()] ?? "NOT_STARTED" : pct >= 1 ? "COMPLETE" : pct > 0 ? "IN_PROGRESS" : "NOT_STARTED";
    if (raw && !STATUS[raw.toLowerCase()]) { issue(`status not understood: "${raw}"`); bad("Status", raw, "Status must be Not Started, In Progress, On Hold or Complete"); }
    if (status === "COMPLETE" && pct < 1 && num(v(r, "% Complete")) !== null) { issue("Status Complete with % Complete below 100: kept Complete (100%)"); bad("% Complete", `${Math.round(pct * 100)}%`, "Status is Complete, so it is saved as 100%", "warning"); }
    if (status === "COMPLETE") pct = 1;
    else if (pct >= 1) status = "COMPLETE";
    // Key: the Pulse ID when there is one; else Row ID / row number (template), or module + title for rows added to an export,
    // so uploading the same edited file twice updates the new rows instead of adding them again.
    const rowId = s(v(r, "Row ID")) ?? (exported ? `N${hash(`${isSection ? "S" : "T"}|${title}|${s(v(r, "Section")) ?? ""}|${s(v(r, "Parent ID")) ?? ""}`)}` : String(i + 2));
    let key = pulseId ? `ID-${safe(pulseId)}` : `${safe(mc)}-R${safe(rowId)}`;
    if (seen.has(key)) { issue(pulseId ? "same Pulse ID twice: later row skipped" : "same Row ID twice: later rows renumbered"); if (pulseId) return; let n = 2; while (seen.has(`${key}-${n}`)) n++; key = `${key}-${n}`; }
    seen.add(key);
    function dateAt(c: string) {
      const cell = v(r, c);
      return date(cell, (k) => { issue(k); bad(c, cell, "date not understood (use a date, or e.g. 1812, 18/12/2026, 18 Dec 2026)"); });
    }
    const gapCodes = isSection ? [] : (s(v(r, "Gap IDs")) ?? "").split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    for (const g of gapCodes) if (!out.gaps.some((x) => x.gapCode === g))
      out.gaps.push({ gapCode: g, moduleCode: mc, title: null, milestone: ms ? { streamKey: sk, code: ms } : null, stage: "NOT_STARTED", sourceStatus: null, owner: null, gapType: null, deliveredBy: null, due: null });
    const t: Row = {
      key, parentKey: null, moduleCode: mc, kind: isSection ? "SECTION" : "TASK", srcRowNo: i + 2, activityCode: null, gapCodes, milestoneCode: ms, title: title.slice(0, 200), detail: s(v(r, "Detail")),
      ownerName: isSection ? null : s(v(r, "Owner")), plannedStart: dateAt("Planned Start"), plannedEnd: dateAt("Planned End"),
      actualStart: dateAt("Actual Start"), actualEnd: dateAt("Actual End"), pct: isSection ? 0 : pct, status: isSection ? "NOT_STARTED" : status, sourceStatus: raw, itemType: "TASK", lifecycleStep: null,
      // A blank cell on an exported row clears the field; on a template row it leaves what Pulse has.
      custom: Object.fromEntries(extra.flatMap((x, k) => { const c = r[x.i]; const val = c instanceof Date ? isoDate(c) : s(c); return val ? [[String(k + 1), val.slice(0, 500)]] : pulseId ? [[String(k + 1), ""]] : []; })),
      ...(pulseId ? { id: pulseId } : {}),
    };
    if (t.plannedStart && t.plannedEnd && t.plannedEnd < t.plannedStart) bad("Planned End", formatDate(t.plannedEnd), `before Planned Start (${formatDate(t.plannedStart)})`, "warning");
    if (t.actualStart && t.actualEnd && t.actualEnd < t.actualStart) bad("Actual End", formatDate(t.actualEnd), `before Actual Start (${formatDate(t.actualStart)})`, "warning");
    if (pulseId) byPulseId.set(pulseId, t);
    out.tasks.push(t);
    pending.push({ t, parentPulseId: s(v(r, "Parent ID")), section: isSection ? null : s(v(r, "Section")), streamKey: sk });
  });
  // Parents: Parent ID first (a row in the file, else an existing task checked at upload); then Section, which joins a
  // Section row of the same module with that title, or makes one just above its first row.
  for (const { t, parentPulseId, section } of pending) {
    if (parentPulseId) {
      const p = byPulseId.get(parentPulseId);
      if (p && p !== t) t.parentKey = p.key;
      else if (!p) t.parentId = parentPulseId;
      continue;
    }
    if (!section) continue;
    const named = out.tasks.find((x) => x.kind === "SECTION" && x.moduleCode === t.moduleCode && x.title.toLowerCase() === section.toLowerCase() && x !== t);
    if (named) { t.parentKey = named.key; continue; }
    const key = `${safe(t.moduleCode)}-S-${safe(section.toLowerCase())}`;
    out.tasks.splice(out.tasks.indexOf(t), 0, { key, parentKey: null, moduleCode: t.moduleCode, kind: "SECTION", srcRowNo: null, activityCode: null, gapCodes: [], milestoneCode: null, title: section.slice(0, 200),
      detail: null, ownerName: null, plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", sourceStatus: null, custom: {}, itemType: "TASK", lifecycleStep: null });
    t.parentKey = key;
  }
  // A parent must not be its own descendant (Parent IDs edited into a loop): break the loop at the row that closes it.
  const byKey = new Map(out.tasks.map((x) => [x.key, x]));
  for (const t of out.tasks) {
    const path = new Set<string>([t.key]);
    for (let p = t.parentKey ? byKey.get(t.parentKey) : undefined; p; p = p.parentKey ? byKey.get(p.parentKey) : undefined) {
      if (path.has(p.key)) { issue("Parent IDs form a loop: row moved to the top level"); problems.push({ sheet: ws.name, row: t.srcRowNo, column: "Parent ID", value: t.id ?? "", message: "Parent IDs form a loop: the row is put at the top level", level: "warning" }); t.parentKey = null; break; }
      path.add(p.key);
    }
  }
  if (!out.tasks.length && !out.streams.length && !out.modules.length && !out.milestones.length && !out.members?.length)
    throw new Error("Nothing to import: no task rows, and the Streams, Modules, Milestones and Team sheets are empty.");
  // Weights: given ones are kept; the rest share what is left of 100% equally.
  const spread = <T extends { weightPct: number }>(items: T[], fixed: (x: T) => number | undefined) => {
    const given = items.filter((x) => (fixed(x) ?? 0) > 0);
    const left = Math.max(0, 100 - given.reduce((a, x) => a + (fixed(x) ?? 0), 0));
    const rest = items.length - given.length;
    for (const x of items) x.weightPct = (fixed(x) ?? 0) > 0 ? fixed(x)! : rest ? Math.round((left / rest) * 10) / 10 : 0;
  };
  spread(out.streams, (x) => fixedStreams.get(x.key));
  for (const st of out.streams) spread(out.modules.filter((m) => m.streamKey === st.key), (m) => fixedModules.get(m.code));
  return out;
}

/** Streams, Modules, Milestones and Team sheets (all optional). Required cells missing = row skipped and counted. */
function readMaster(wb: ExcelJS.Workbook, out: ParsedProgram, streamKey: (name: string) => string, issue: (k: string) => void) {
  const sheet = (name: string) => {
    const ws = wb.getWorksheet(name);
    if (!ws) return null;
    const rows = sheetRows(ws);
    const h = (rows[0] ?? []).map((c) => header(s(c) ?? ""));
    return { rows: rows.slice(1).filter((r) => r.some((c) => c !== null && c !== "")), get: (r: Cell[], col: string) => { const i = h.indexOf(header(col)); return i >= 0 ? r[i] ?? null : null; } };
  };
  const pulseId = (v: Cell) => { const id = s(v); return id ? { id } : {}; };
  const pctOf = (v: Cell) => { const n = num(v); return n == null ? 0 : n <= 1 && n > 0 ? n * 100 : n; };
  // Streams, Modules, Milestones: the Setup grids' columns (old headings such as "Due Date" and "Module Lead Email" still read)
  const keyed = (name: string, kind: SetupKind) => {
    const ws = wb.getWorksheet(name);
    if (!ws) return [];
    const rows = sheetRows(ws);
    const hm = headerMap(kind, (rows[0] ?? []).map((c) => s(c) ?? ""));
    if (!hm) { issue(`${name} sheet: heading row not recognised, sheet skipped`); return []; }
    return rows.slice(1).filter((r) => r.some((c) => c !== null && c !== "")).map((r) => {
      const o: Record<string, Cell> = {};
      hm.forEach((k, i) => { if (k) o[k] = r[i] ?? null; });
      return o;
    });
  };
  for (const r of keyed("Streams", "streams")) {
    const name = s(r.name);
    if (!name) { issue("Streams sheet: row without Stream skipped"); continue; }
    const k = streamKey(name);
    const row = out.streams.find((x) => x.key === k)!;
    row.weightPct = pctOf(r.weight);
    const d = s(r.description);
    if (d) row.description = d.slice(0, 1000);
    const id = s(r.id);
    if (id) row.id = id;
  }
  for (const r of keyed("Modules", "modules")) {
    const t = tidy("modules", { name: s(r.name) ?? "" }); // code from "Project System (PS)"
    const stream = s(r.stream), code = (s(r.code) ?? t.code ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12), name = s(r.name);
    if (!stream || !code || !name) { issue("Modules sheet: row missing Stream, Module Code or Module Name skipped"); continue; }
    if (out.modules.some((m) => m.code === code)) { issue("Modules sheet: same Module Code twice, later row skipped"); continue; }
    const lead = s(r.lead)?.split("/")[0].trim() ?? null;
    out.modules.push({
      code, name, streamKey: streamKey(stream), sourceSheet: "Modules", weightPct: pctOf(r.weight),
      leadEmail: lead?.includes("@") ? lead.toLowerCase() : null, leadName: lead && !lead.includes("@") ? lead : null,
      parentCode: s(r.parent)?.toUpperCase() ?? null, ...pulseId(r.id ?? null),
    });
  }
  for (const r of keyed("Milestones", "milestones")) {
    const code = s(r.code)?.toUpperCase(), name = s(r.name);
    if (!code || !name) { issue("Milestones sheet: row missing Milestone Code or Name skipped"); continue; }
    const moduleCode = s(r.module)?.toUpperCase() ?? null;
    const mod = moduleCode ? out.modules.find((m) => m.code === moduleCode) : null;
    const stream = s(r.stream);
    const sk = mod ? mod.streamKey : stream ? streamKey(stream) : null;
    if (out.milestones.some((m) => m.streamKey === sk && m.code === code && (m.moduleCode ?? null) === moduleCode)) { issue("Milestones sheet: same milestone twice, later row skipped"); continue; }
    const w = num(r.weight ?? null);
    out.milestones.push({
      streamKey: sk, code: code.slice(0, 10), name: name.slice(0, 200), start: date(r.start ?? null, issue), due: date(r.end ?? null, issue), moduleCode,
      value: num(r.value ?? null), weightPct: w == null ? null : w <= 1 && w > 0 ? w * 100 : w, ...pulseId(r.id ?? null),
    });
  }
  // Program sheet: Field | Value
  const pg = wb.getWorksheet("Program");
  if (pg) {
    const info: Record<string, string | number | null> = {};
    for (const r of sheetRows(pg).slice(1)) {
      const f = PROGRAM_FIELDS.find((x) => x.label.toLowerCase() === (s(r[0]) ?? "").replace(/\s*\*\s*$/, "").trim().toLowerCase());
      if (!f || r[1] == null || r[1] === "") continue;
      info[f.key] = f.kind === "date" ? date(r[1], issue) : f.kind === "number" ? num(r[1]) : s(r[1]);
    }
    if (Object.keys(info).length) out.programInfo = info;
  }
  // Resources sheet
  const rs = sheet("Resources");
  for (const r of rs?.rows ?? []) {
    const name = s(rs!.get(r, "Name"));
    if (!name) { issue("Resources sheet: row without Name skipped"); continue; }
    const pct = num(rs!.get(r, "Allocation %"));
    (out.resourceRows ??= []).push({
      name, email: s(rs!.get(r, "Email"))?.toLowerCase() ?? null, employeeId: s(rs!.get(r, "Employee ID")), phone: s(rs!.get(r, "Phone")),
      designation: s(rs!.get(r, "Designation")), resourceType: s(rs!.get(r, "Type")), location: s(rs!.get(r, "Location")),
      joinedOn: date(rs!.get(r, "Joined On"), issue), weeklyHours: num(rs!.get(r, "Weekly Hours")), moduleCode: s(rs!.get(r, "Module Code"))?.toUpperCase() ?? null,
      pct: pct == null ? 100 : pct > 0 && pct <= 1 ? pct * 100 : pct,
      generalManagement: parseYesNo(rs!.get(r, "General Management")),
    });
  }
  const tm = sheet("Team");
  const members: { email: string; role: string }[] = [];
  for (const r of tm?.rows ?? []) {
    const email = s(tm!.get(r, "Email"))?.toLowerCase(), role = s(tm!.get(r, "Role"));
    if (!email || !role) { issue("Team sheet: row missing Email or Role skipped"); continue; }
    if (email === "someone@company.com") continue; // the template's example row
    members.push({ email, role });
  }
  if (members.length) out.members = members;
}
