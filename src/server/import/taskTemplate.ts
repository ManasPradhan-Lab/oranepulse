// The Pulse task template: one "Tasks" sheet, one row per task, for any program (Manas's rule: every import offers a
// downloadable template). Parsed into the same ParsedProgram as the EEP workbook, so both share writeProgram().
import ExcelJS from "exceljs";
import { parseDateInput, isoDate } from "@/lib/dates";
import type { ParsedProgram, TaskStatus } from "./eepWorkbook";
import { type Cell, d, num, s, sheetRows } from "./xlsx";

export const TEMPLATE_COLUMNS = [
  ["Row ID", "Optional. Keep it when you re-import, so the same row is updated instead of added. Blank = the row number."],
  ["Stream", "Workstream name, e.g. SAP Stabilisation. Blank = Main."],
  ["Module Code", "Required. Short code, e.g. PS, MM, FIN."],
  ["Module Name", "Optional. Full name, e.g. Project System."],
  ["Section", "Optional. Rows with the same section are grouped under it."],
  ["Task", "Required. What has to be done."],
  ["Detail", "Optional. More text."],
  ["Owner", "Optional. Name of the person responsible."],
  ["Milestone", "Optional. M1, M2 ... (created if missing)."],
  ["Planned Start", "Date. Excel date, or typed like 1812 (18 Dec this year), 18/12/2026, 18 Dec 2026."],
  ["Planned End", "Date, as above."],
  ["Actual Start", "Date, as above."],
  ["Actual End", "Date, as above."],
  ["% Complete", "0 to 100 (or 0.0 to 1.0)."],
  ["Status", "Not Started, In Progress, On Hold or Complete. Blank = from % Complete."],
  ["Gap IDs", "Optional. Requirement codes, comma separated, e.g. FG-PS-001, FG-PS-004."],
] as const;
const CUSTOM_NOTE = "Custom field of this program. Any extra column after Gap IDs becomes a custom field with that label (up to 10 per program).";

const STATUS: Record<string, TaskStatus> = { "not started": "NOT_STARTED", "in progress": "IN_PROGRESS", "on hold": "ON_HOLD", complete: "COMPLETE", completed: "COMPLETE", done: "COMPLETE" };
const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x";

/** The downloadable template: Tasks sheet with the exact columns and one example row, plus a Notes sheet. */
export async function buildTemplate(customLabels: string[] = []) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  const ws = wb.addWorksheet("Tasks", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [...TEMPLATE_COLUMNS.map(([h]) => h), ...customLabels].map((h) => ({ header: h, key: h, width: Math.max(12, h.length + 4) }));
  ws.getRow(1).font = { bold: true };
  ws.addRow(["", "SAP Stabilisation", "PS", "Project System", "A. Requirements and Design", "Budget approval workflow design", "CJ30 > CJ32 approval steps",
    "Ishaan Bhat", "M1", new Date(Date.UTC(2027, 0, 4)), new Date(Date.UTC(2027, 0, 22)), null, null, 0, "Not Started", "FG-PS-001"]);
  for (const c of [10, 11, 12, 13]) ws.getColumn(c).numFmt = "dd mmm yyyy";
  const notes = wb.addWorksheet("Notes");
  notes.columns = [{ header: "Column", key: "c", width: 18 }, { header: "What to put in it", key: "n", width: 90 }];
  notes.getRow(1).font = { bold: true };
  for (const [c, n] of TEMPLATE_COLUMNS) notes.addRow([c, n]);
  for (const c of customLabels) notes.addRow([c, CUSTOM_NOTE]);
  if (!customLabels.length) notes.addRow(["(your columns)", CUSTOM_NOTE]);
  notes.addRow([]);
  notes.addRow(["Re-import", "Upload the same file again after changes: rows are matched by Row ID (or row number) and updated; new rows are added with new reference numbers."]);
  return Buffer.from(await wb.xlsx.writeBuffer());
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
  const h = (rows[0] ?? []).map((c) => (s(c) ?? "").toLowerCase());
  const col = (name: string) => h.indexOf(name.toLowerCase());
  if (col("Task") < 0 || col("Module Code") < 0) throw new Error('This is not the Pulse task template: the first row needs "Module Code" and "Task" columns. Download the template and copy your rows into it.');
  const issues: Record<string, number> = {};
  const issue = (k: string) => { issues[k] = (issues[k] ?? 0) + 1; };
  const v = (r: Cell[], name: string) => { const i = col(name); return i >= 0 ? r[i] ?? null : null; };
  // Extra columns = custom fields, by label (writeProgram matches them to the program's slots).
  const known = new Set(TEMPLATE_COLUMNS.map(([c]) => c.toLowerCase()));
  const extra = (rows[0] ?? []).map((c, i) => ({ i, label: (s(c) ?? "").trim() })).filter((x) => x.label && !known.has(x.label.toLowerCase())).slice(0, 10);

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
    if (ms && !out.milestones.some((m) => m.streamKey === sk && m.code === ms)) out.milestones.push({ streamKey: sk, code: ms, name: ms, due: null });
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
  if (!out.tasks.length) throw new Error("No task rows found under the header row.");
  const share = Math.round(1000 / Math.max(1, out.streams.length)) / 10;
  out.streams.forEach((x) => (x.weightPct = share));
  for (const st of out.streams) {
    const mods = out.modules.filter((m) => m.streamKey === st.key);
    mods.forEach((m) => (m.weightPct = Math.round(1000 / mods.length) / 10));
  }
  return out;
}
