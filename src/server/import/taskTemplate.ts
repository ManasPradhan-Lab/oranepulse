// The Pulse task template: one "Tasks" sheet, one row per task, for any program (Manas's rule: every import offers a
// downloadable template). Parsed into the same ParsedProgram as the EEP workbook, so both share writeProgram().
import ExcelJS from "exceljs";
import { parseDateInput, isoDate } from "@/lib/dates";
import type { ParsedProgram, TaskStatus } from "./eepWorkbook";
import { type Cell, d, num, s, sheetRows } from "./xlsx";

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
/** Master setup sheets (optional): fill them once to set up a program before or with its tasks. */
export const MASTER_SHEETS = {
  Streams: [
    ["Stream *", "Workstream name, e.g. SAP Stabilisation, Digital Apps."],
    ["Weight %", "Optional. Share of the program, e.g. 60. Blank = split equally."],
  ],
  Modules: [
    ["Stream *", "Stream the module belongs to (as on the Streams sheet)."],
    ["Module Code *", "Short code, e.g. MM, EWM, PS."],
    ["Module Name *", "Full name, e.g. Materials Management."],
    ["Weight %", "Optional. Share of its stream. Blank = split equally."],
    ["Module Lead Email", "Optional. Email of an existing user who leads the module."],
  ],
  Milestones: [
    ["Milestone Code *", "M1, M2 ... (tasks use this code in their Milestone column)."],
    ["Milestone Name *", "e.g. Blueprint Sign-Off."],
    ["Stream", "Optional. Blank = the whole program."],
    ["Due Date", "Date, as on the Tasks sheet."],
    ["Value", "Optional. Contract value of the milestone in the program's currency."],
    ["Weight %", "Optional. Share of the program's progress. Blank = split equally."],
  ],
  Team: [
    ["Email *", "Email of an existing Pulse user (others ask through Request Access first)."],
    ["Role *", "Program Manager, Delivery Manager, Module Lead, Engineer, Contractor, Customer Sponsor, Customer PM or Customer Resource."],
  ],
} as const;
const header = (h: string) => h.replace(/\s*\*\s*$/, "").trim().toLowerCase();

const CUSTOM_NOTE = "Custom field of this program. Any extra column after Gap IDs becomes a custom field with that label (up to 10 per program).";

const STATUS: Record<string, TaskStatus> = { "not started": "NOT_STARTED", "in progress": "IN_PROGRESS", "on hold": "ON_HOLD", complete: "COMPLETE", completed: "COMPLETE", done: "COMPLETE" };
const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x";

/** The downloadable template: Tasks sheet with the exact columns and one example row, plus a Notes sheet. */
export type MasterPrefill = {
  streams: { name: string; weightPct: number }[];
  modules: { stream: string; code: string; name: string; weightPct: number; leadEmail: string | null }[];
  milestones: { code: string; name: string; stream: string | null; due: Date | null; weightPct: number | null }[];
};

export async function buildTemplate(customLabels: string[] = [], master?: MasterPrefill) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  const ws = wb.addWorksheet("Tasks", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [...TEMPLATE_COLUMNS.map(([h]) => h), ...customLabels].map((h) => ({ header: h, key: h, width: Math.max(12, h.length + 4) }));
  styleHeader(ws);
  ws.addRow(["", "SAP Stabilisation", "PS", "Project System", "A. Requirements and Design", "Budget approval workflow design", "CJ30 > CJ32 approval steps",
    "Ishaan Bhat", "M1", new Date(Date.UTC(2027, 0, 4)), new Date(Date.UTC(2027, 0, 22)), null, null, 0, "Not Started", "FG-PS-001"]);
  for (const c of [10, 11, 12, 13]) ws.getColumn(c).numFmt = "dd mmm yyyy";
  // Master sheets start empty for a new program, or hold the program's current setup so it can be edited and re-imported.
  const rowsOf: Record<keyof typeof MASTER_SHEETS, (string | number | Date | null)[][]> = {
    Streams: master?.streams.map((x) => [x.name, x.weightPct || null]) ?? [],
    Modules: master?.modules.map((m) => [m.stream, m.code, m.name, m.weightPct || null, m.leadEmail]) ?? [],
    Milestones: master?.milestones.map((m) => [m.code, m.name, m.stream, m.due, null, m.weightPct]) ?? [],
    Team: [],
  };
  for (const [name, cols] of Object.entries(MASTER_SHEETS) as [keyof typeof MASTER_SHEETS, readonly (readonly [string, string])[]][]) {
    const sh = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sh.columns = cols.map(([h]) => ({ header: h, key: h, width: Math.max(14, h.length + 6) }));
    styleHeader(sh);
    for (const r of rowsOf[name]) sh.addRow(r);
    if (name === "Milestones") sh.getColumn(4).numFmt = "dd mmm yyyy";
  }
  const notes = wb.addWorksheet("Notes");
  notes.columns = [{ header: "Column", key: "c", width: 18 }, { header: "What to put in it", key: "n", width: 90 }];
  notes.getRow(1).font = { bold: true };
  notes.addRow(["Columns marked *", "Required. Rows missing one are skipped and counted in the preview."]);
  notes.addRow([]);
  notes.addRow(["TASKS SHEET", ""]);
  for (const [c, n] of TEMPLATE_COLUMNS) notes.addRow([c, n]);
  for (const c of customLabels) notes.addRow([c, CUSTOM_NOTE]);
  if (!customLabels.length) notes.addRow(["(your columns)", CUSTOM_NOTE]);
  for (const [name, cols] of Object.entries(MASTER_SHEETS)) {
    notes.addRow([]);
    notes.addRow([`${name.toUpperCase()} SHEET`, name === "Team" ? "Optional. Adds existing users to the program with a role." : "Optional. Master setup: fill it once; you can import it with no tasks."]);
    for (const [c, n] of cols) notes.addRow([c, n]);
  }
  notes.eachRow((r) => { if (/SHEET$/.test(String(r.getCell(1).value ?? ""))) r.font = { bold: true }; });
  notes.addRow([]);
  notes.addRow(["Re-import", "Upload the same file again after changes: rows are matched by Row ID (or row number) and updated; new rows are added with new reference numbers."]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Bold header; required columns (" *") get a red star colour and a light fill. */
function styleHeader(ws: ExcelJS.Worksheet) {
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
  const known = new Set(TEMPLATE_COLUMNS.map(([c]) => header(c)));
  const extra = (rows[0] ?? []).map((c, i) => ({ i, label: (s(c) ?? "").replace(/\s*\*\s*$/, "").trim() })).filter((x) => x.label && !known.has(header(x.label))).slice(0, 10);

  const out: ParsedProgram = {
    source, reportDate: null, ragGreen: -0.05, ragAmber: -0.15, streams: [], modules: [], milestones: [],
    customFields: extra.map((x, k) => ({ slot: k + 1, label: x.label.slice(0, 40), type: /date|eta/i.test(x.label) ? "date" : "text" })), gaps: [], tasks: [],
    dependencies: [], risks: [], openItems: [], deliverables: [], scopeItems: [], resources: [], lifecycle: null, issues,
  };
  const streamKey = (name: string) => {
    let st = out.streams.find((x) => x.name === name);
    if (!st) { st = { key: safe(name).toUpperCase().slice(0, 12), name, weightPct: 0 }; out.streams.push(st); }
    return st.key;
  };
  readMaster(wb, out, streamKey, issue);
  const fixedStreams = new Map(out.streams.map((x) => [x.key, x.weightPct]));
  const fixedModules = new Map(out.modules.map((m) => [m.code, m.weightPct]));
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const title = s(v(r, "Task"));
    const mc = s(v(r, "Module Code"))?.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
    if (!title && !mc) return;
    if (!title || !mc) { issue("row without Module Code or Task: skipped"); return; }
    const sk = streamKey(s(v(r, "Stream")) ?? "Main");
    if (!out.modules.some((m) => m.code === mc)) out.modules.push({ code: mc, name: s(v(r, "Module Name")) ?? mc, streamKey: sk, sourceSheet: ws.name, weightPct: 0 });
    const section = s(v(r, "Section"));
    let parentKey: string | null = null;
    if (section) {
      parentKey = `${safe(mc)}-S-${safe(section.toLowerCase())}`;
      if (!out.tasks.some((t) => t.key === parentKey))
        out.tasks.push({ key: parentKey, parentKey: null, moduleCode: mc, kind: "SECTION", srcRowNo: null, activityCode: null, gapCodes: [], milestoneCode: null, title: section.slice(0, 200),
          detail: null, ownerName: null, plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", sourceStatus: null, custom: {}, itemType: "TASK", lifecycleStep: null });
    }
    const ms = s(v(r, "Milestone"))?.toUpperCase() ?? null;
    if (ms && !out.milestones.some((m) => (m.streamKey === sk || m.streamKey === null) && m.code === ms)) out.milestones.push({ streamKey: sk, code: ms, name: ms, due: null });
    let pct = num(v(r, "% Complete")) ?? 0;
    if (pct > 1) pct = pct / 100;
    pct = Math.max(0, Math.min(1, pct));
    const raw = s(v(r, "Status"));
    let status: TaskStatus = raw ? STATUS[raw.toLowerCase()] ?? "NOT_STARTED" : pct >= 1 ? "COMPLETE" : pct > 0 ? "IN_PROGRESS" : "NOT_STARTED";
    if (raw && !STATUS[raw.toLowerCase()]) issue(`status not understood: "${raw}"`);
    if (status === "COMPLETE") pct = 1;
    else if (pct >= 1) status = "COMPLETE";
    const rowId = s(v(r, "Row ID")) ?? String(i + 2);
    let key = `${safe(mc)}-R${safe(rowId)}`;
    if (seen.has(key)) { issue("same Row ID twice: later rows renumbered"); let n = 2; while (seen.has(`${key}-${n}`)) n++; key = `${key}-${n}`; }
    seen.add(key);
    const gapCodes = (s(v(r, "Gap IDs")) ?? "").split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    for (const g of gapCodes) if (!out.gaps.some((x) => x.gapCode === g))
      out.gaps.push({ gapCode: g, moduleCode: mc, title: null, milestone: ms ? { streamKey: sk, code: ms } : null, stage: "NOT_STARTED", sourceStatus: null, owner: null, gapType: null, deliveredBy: null, due: null });
    out.tasks.push({
      key, parentKey, moduleCode: mc, kind: "TASK", srcRowNo: i + 2, activityCode: null, gapCodes, milestoneCode: ms, title: title.slice(0, 200), detail: s(v(r, "Detail")),
      ownerName: s(v(r, "Owner")), plannedStart: date(v(r, "Planned Start"), issue), plannedEnd: date(v(r, "Planned End"), issue),
      actualStart: date(v(r, "Actual Start"), issue), actualEnd: date(v(r, "Actual End"), issue), pct, status, sourceStatus: raw, itemType: "TASK", lifecycleStep: null,
      custom: Object.fromEntries(extra.flatMap((x, k) => { const c = r[x.i]; const val = c instanceof Date ? isoDate(c) : s(c); return val ? [[String(k + 1), val.slice(0, 500)]] : []; })),
    });
  });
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
  const pctOf = (v: Cell) => { const n = num(v); return n == null ? 0 : n <= 1 && n > 0 ? n * 100 : n; };
  const st = sheet("Streams");
  for (const r of st?.rows ?? []) {
    const name = s(st!.get(r, "Stream"));
    if (!name) { issue("Streams sheet: row without Stream skipped"); continue; }
    const k = streamKey(name);
    out.streams.find((x) => x.key === k)!.weightPct = pctOf(st!.get(r, "Weight %"));
  }
  const md = sheet("Modules");
  for (const r of md?.rows ?? []) {
    const stream = s(md!.get(r, "Stream")), code = s(md!.get(r, "Module Code"))?.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12), name = s(md!.get(r, "Module Name"));
    if (!stream || !code || !name) { issue("Modules sheet: row missing Stream, Module Code or Module Name skipped"); continue; }
    if (out.modules.some((m) => m.code === code)) { issue("Modules sheet: same Module Code twice, later row skipped"); continue; }
    out.modules.push({ code, name, streamKey: streamKey(stream), sourceSheet: "Modules", weightPct: pctOf(md!.get(r, "Weight %")), leadEmail: s(md!.get(r, "Module Lead Email"))?.toLowerCase() ?? null });
  }
  const ms = sheet("Milestones");
  for (const r of ms?.rows ?? []) {
    const code = s(ms!.get(r, "Milestone Code"))?.toUpperCase(), name = s(ms!.get(r, "Milestone Name"));
    if (!code || !name) { issue("Milestones sheet: row missing Milestone Code or Name skipped"); continue; }
    const stream = s(ms!.get(r, "Stream"));
    const sk = stream ? streamKey(stream) : null;
    if (out.milestones.some((m) => m.streamKey === sk && m.code === code)) { issue("Milestones sheet: same milestone twice, later row skipped"); continue; }
    const w = num(ms!.get(r, "Weight %"));
    out.milestones.push({ streamKey: sk, code: code.slice(0, 10), name: name.slice(0, 200), due: date(ms!.get(r, "Due Date"), issue), value: num(ms!.get(r, "Value")), weightPct: w == null ? null : w <= 1 && w > 0 ? w * 100 : w });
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
