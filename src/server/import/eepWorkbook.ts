// Reads an EEP-style consolidated programme workbook (one "Plan – <module>" sheet per module plus Gaps, Dependencies,
// Risks, Open Items, Deliverables, RICEFW Register_NEW, Resources EEP, Milestone Definitions, Detailed Scope, Config).
// Port of data/eep/extract_eep_seed.py (the extractor the prototypes used), returning a ParsedProgram that
// writeProgram() saves. Pure: no database, so it can be tested on a workbook file.
import type ExcelJS from "exceljs";
import { type Cell, type Row, d, get, header, num, s, sheetRows } from "./xlsx";
import { objectTitle } from "@/lib/taskTitle";

export type TaskStatus = "NOT_STARTED" | "IN_PROGRESS" | "ON_HOLD" | "COMPLETE";

export type Problem = { sheet: string; row: number | null; column: string; value: string; message: string; level: "error" | "warning" };

export type ParsedProgram = {
  source: string;
  reportDate: string | null;
  ragGreen: number;
  ragAmber: number;
  /** TEMPLATE = Pulse task template or a whole-programme export: re-imports never overwrite what the file doesn't carry
   *  (RAG thresholds, item type, lifecycle step, gap details). Absent = the EEP workbook, which carries everything. */
  origin?: "TEMPLATE";
  /** Row-level validation of a template / plan upload (Update Plan). Any "error" stops the save until the file is fixed. */
  problems?: Problem[];
  /** Change preview made at upload against the program (src/server/import/changes.ts, diff.ts); shown before saving. */
  preview?: import("./diff").ChangePreview;
  // `id` = "Pulse ID" column of a whole-programme export: the stable database id of the record to update.
  streams: { key: string; name: string; weightPct: number; id?: string; description?: string | null }[];
  modules: { code: string; name: string; streamKey: string; sourceSheet: string | null; weightPct: number; leadEmail?: string | null; leadName?: string | null; parentCode?: string | null; id?: string }[];
  milestones: { streamKey: string | null; code: string; name: string; due: string | null; start?: string | null; moduleCode?: string | null; value?: number | null; weightPct?: number | null; id?: string }[];
  /** Program sheet of the master template (Field | Value), keyed like PROGRAM_FIELDS; applied by Program Manager and above. */
  programInfo?: Record<string, string | number | null>;
  /** Resources sheet of the master template: people on this program and their allocation. */
  resourceRows?: { name: string; email: string | null; employeeId: string | null; phone: string | null; designation: string | null; resourceType: string | null; location: string | null; joinedOn: string | null; weeklyHours: number | null; moduleCode: string | null; pct: number; generalManagement?: "ORG" | "PROJECT" | "OFF" }[];
  /** Team sheet of the task template: existing accounts added to the program (checked against the importer's rights). */
  members?: { email: string; role: string }[];
  customFields: { slot: number; label: string; type: string }[];
  gaps: {
    gapCode: string; moduleCode: string; title: string | null; milestone: { streamKey: string; code: string } | null; stage: string;
    sourceStatus: string | null; owner: string | null; gapType: string | null; deliveredBy: string | null; due: string | null;
  }[];
  tasks: {
    key: string; parentKey: string | null; moduleCode: string; kind: "SECTION" | "TASK"; srcRowNo: number | null; activityCode: string | null;
    gapCodes: string[]; milestoneCode: string | null; title: string; detail: string | null; ownerName: string | null;
    plannedStart: string | null; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null;
    pct: number; status: TaskStatus; sourceStatus: string | null; custom: Record<string, string>; itemType: string; lifecycleStep: string | null;
    /** Pulse ID of an existing task (export), and its parent's Pulse ID when the parent row is not in the file. */
    id?: string; parentId?: string | null;
  }[];
  dependencies: {
    no: number; stream: string | null; module: string | null; description: string | null; itemsCovered: string | null; linkedGapCodes: string[];
    requestType: string | null; internalOwner: string | null; customerOwner: string | null; raisedOn: string | null; status: string; log: string | null;
  }[];
  risks: { no: number; area: string | null; module: string | null; title: string; severity: string | null; impact: string | null; mitigation: string | null; ownerName: string | null; status: string }[];
  openItems: { key: string; area: string | null; title: string; impact: string | null; owner: string | null; neededBy: string | null; linkedGapCode: string | null; status: string }[];
  deliverables: { key: string; streamKey: string | null; milestoneCode: string | null; title: string; planLink: string | null; buildStatus: string | null; customerSignoff: string | null; evidence: string | null }[];
  scopeItems: { key: string; moduleCode: string; processArea: string | null; processCode: string | null; title: string; detail: string | null; type: string | null; ownerName: string | null; source: "CONTRACT" | "ADD_IN"; status: "OPEN" | "CLOSED" }[];
  resources: { key: string; name: string; resourceType: string | null; designation: string | null; location: string | null; allocationPct: number | null }[];
  lifecycle: { itemType: string; steps: { code: string; label: string; pct: number | null; exit_criteria: string | null }[] } | null;
  issues: Record<string, number>;
};

// ------------------------------------------------------------------ the EEP layout (defaults; unknown plan sheets still load)
const STREAMS = [
  { key: "SAP", name: "SAP Stabilisation", prefix: "SAP Stabilisation", weight: 40 },
  { key: "DIG", name: "Digital Applications (incl. cameras)", prefix: "Digital Applications", weight: 35 },
  { key: "CYB", name: "Cybersecurity (ISO 27001)", prefix: "Cybersecurity", weight: 20 },
  { key: "ITSM", name: "ITSM, ALM & SAP Basis", prefix: "ITSM", weight: 5 },
];
const SHEETS: Record<string, [string, string, string]> = {
  "Plan – PS": ["PS", "Project System (PS) + PS App", "SAP"], "Plan – EAM": ["EAM", "Enterprise Asset Mgmt", "SAP"],
  "Plan – EWM": ["EWM", "Extended Warehouse Mgmt", "SAP"], "Plan – MM": ["MM", "Materials Management", "SAP"],
  "Plan - SD": ["SD", "Sales & Distribution", "SAP"], "Plan – HCM": ["HCM", "SAP HCM", "SAP"], "Plan – EHSM": ["EHSM", "Environment, Health & Safety", "SAP"],
  "Plan – Finance": ["FIN", "Finance (FI/CO)", "SAP"], "Plan – SEMS": ["SEMS", "SEMS", "DIG"], "Plan – Asset Mgmt": ["ASSET", "Asset Management App", "DIG"],
  "Plan – HR App": ["HRAPP", "Unified HR App", "DIG"], "Plan – Board Gov": ["BGA", "Board Governance App", "DIG"], "Plan – Cameras": ["CAM", "Camera meter reading", "DIG"],
  "Plan – Cyber": ["ISO", "ISO 27001", "CYB"], "Plan – ITSM-ALM": ["ITSM", "ITSM, Cloud ALM & Basis", "ITSM"],
};
const MS_MAP: Record<string, string> = {
  M1: "M1", "M1 carry-over": "M1", "Phase 2 carry-over": "M1", M2: "M2", "M2 build": "M2", M3: "M3", "M3 analytics": "M3", "Smart Maintenance pilot": "M3",
  M4: "M4", "UAT / readiness": "M4", "Go-live": "M4", Wave: "M4", M5: "M5", M6: "M6", "M!": "M1",
  "Phase 1": "M1", "Phase 2": "M1", "Phase 3": "M2", "Phase 4": "M3", "Phase 5": "M4", "Phase 6": "M5", "Phase 7": "M6",
};
const ST_MAP: Record<string, TaskStatus | null> = {
  Complete: "COMPLETE", "In Progress": "IN_PROGRESS", "In Process": "IN_PROGRESS", "Not Started": "NOT_STARTED", "Not Start": "NOT_STARTED",
  "On Hold": "ON_HOLD", Overdue: null, "Move it to HR App": "ON_HOLD", "Move it to HR APP": "ON_HOLD",
};
const CF = ["RICEFW ID", "Dependency ID", "Completion ETA", "ETA to Close", "Document Status", "DEMO (Pre-UAT)", "Resource", "Comment", "Comments", "Remarks", "FRD", "FRD Document Title", "Depenendency"];
const CF_LABEL: Record<string, string> = { "ETA to Close": "Completion ETA", Comments: "Comment", Remarks: "Comment", "FRD Document Title": "FRD", Depenendency: "Dependency note" };
const GAP_MODULE: Record<string, string> = {
  "Asset Mgmt": "ASSET", "HR App": "HRAPP", "Board Gov": "BGA", "ISO 27001": "ISO", TV: "FIN", REFX: "FIN", AA: "FIN", AP: "FIN", GL: "FIN", AR: "FIN", FM: "FIN",
};
const HCM_AREAS = ["Organizational Management", "Personnel Administration", "Payroll & Taxation", "Time Management", "Loan Management", "HCM Reporting & Analytics", "Capacity Building"];
// Finance sub-areas in Detailed Scope all belong to the Finance plan.
const SCOPE_MODULE: Record<string, string> = {
  ...GAP_MODULE, Finance: "FIN", "Period End": "FIN", "FI-PS": "FIN", TAX: "FIN", BANK: "FIN", GM: "FIN", "FI-HCM": "FIN", IM: "FIN", "FI-SD": "FIN", "CO & IO": "FIN",
};
const GSTAGE: Record<string, string> = { Complete: "SIGNED_OFF", Partial: "IN_DEV" };

const isNum = (v: Cell) => typeof v === "number";
/** URL-safe piece of a record id. */
const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x";
const blank = (v: Cell) => v === null || v === "" || v === " ";

/** Module code for a plan sheet the EEP map doesn't know: capitals of its name, e.g. "Plan – Quality Mgmt" -> "QM". */
function codeFor(sheet: string) {
  const name = sheet.replace(/^Plan\s*[–-]\s*/, "").trim();
  const caps = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return (caps.length > 1 ? caps.map((w) => w[0]).join("") : name).toUpperCase().slice(0, 8);
}

export function parseEepWorkbook(wb: ExcelJS.Workbook, source = "workbook.xlsx"): ParsedProgram {
  const sheet = (name: string) => wb.getWorksheet(name);
  const rowsOf = (name: string): Row[] | null => { const ws = sheet(name); return ws ? sheetRows(ws) : null; };
  const issues: Record<string, number> = {};
  const issue = (k: string) => { issues[k] = (issues[k] ?? 0) + 1; };

  const out: ParsedProgram = {
    source, reportDate: null, ragGreen: -0.05, ragAmber: -0.15, streams: [], modules: [], milestones: [], customFields: [], gaps: [], tasks: [],
    dependencies: [], risks: [], openItems: [], deliverables: [], scopeItems: [], resources: [], lifecycle: null, issues,
  };

  // ---------------------------------------------------------------- Config: report date, RAG thresholds, stream weights
  const streams = STREAMS.map((x) => ({ ...x }));
  const cfg = rowsOf("Config");
  if (cfg) {
    let inStreams = false;
    for (const r of cfg) {
      const k = s(r[0]);
      if (k === "Report / status date") out.reportDate = d(r[1]);
      else if (k?.startsWith("RAG – Green")) out.ragGreen = num(r[1]) ?? out.ragGreen;
      else if (k?.startsWith("RAG – Amber")) out.ragAmber = num(r[1]) ?? out.ragAmber;
      else if (k === "Workstream" && s(r[1]) === "Weight") inStreams = true;
      else if (inStreams) {
        if (!k || k === "Total") { inStreams = false; continue; }
        const st = streams.find((x) => k.startsWith(x.prefix));
        const w = num(r[1]);
        if (st && w !== null) { st.name = k; st.weight = Math.round(w * 1000) / 10; }
      }
    }
  }
  out.streams = streams.map(({ key, name, weight }) => ({ key, name, weightPct: weight }));

  // ---------------------------------------------------------------- milestones per stream
  const ms = rowsOf("Milestone Definitions");
  if (ms) {
    let cur: string | null = null;
    for (const r of ms.slice(3)) {
      const a = s(r[0]);
      if (a) {
        const st = streams.find((x) => a.startsWith(x.prefix));
        if (st) cur = st.key;
        else if (a.startsWith("SAP M3") || a.startsWith("How")) cur = null;
      }
      const code = s(r[1]);
      if (cur && code && /^M\d$/.test(code)) out.milestones.push({ streamKey: cur, code, name: s(r[2]) ?? code, due: null });
    }
  } else issue("no Milestone Definitions sheet");
  const msKey = (streamKey: string, code: string | null) => (code && out.milestones.some((m) => m.streamKey === streamKey && m.code === code) ? code : null);

  // ---------------------------------------------------------------- custom fields
  const labels: string[] = [];
  for (const c of CF) { const l = CF_LABEL[c] ?? c; if (!labels.includes(l)) labels.push(l); }
  out.customFields = labels.slice(0, 10).map((label, i) => ({ slot: i + 1, label, type: label.includes("ETA") ? "date" : "text" }));
  const slot = new Map(out.customFields.map((f) => [f.label, f.slot]));

  // ---------------------------------------------------------------- plan sheets -> modules, sections, tasks, gaps
  const gaps = new Map<string, ParsedProgram["gaps"][number]>();
  const ensureGap = (code: string | null, mod: string, title: string | null) => {
    if (!code || ["N/A", "NA", "-"].includes(code)) return null;
    code = code.trim();
    if (!gaps.has(code)) gaps.set(code, { gapCode: code, moduleCode: mod, title, milestone: null, stage: "NOT_STARTED", sourceStatus: null, owner: null, gapType: null, deliveredBy: null, due: null });
    return gaps.get(code)!;
  };
  const planSheets = wb.worksheets.map((w) => w.name).filter((n) => /^Plan\s*[–-]\s*/.test(n));
  const sectionKeys = new Set<string>();
  for (const sh of planSheets) {
    const [mc, mn, st] = SHEETS[sh] ?? [codeFor(sh), sh.replace(/^Plan\s*[–-]\s*/, ""), streams[0].key];
    if (!SHEETS[sh]) issue(`plan sheet "${sh}" not in the EEP layout: loaded as module ${mc} in ${streams[0].name}`);
    out.modules.push({ code: mc, name: mn, streamKey: st, sourceSheet: sh, weightPct: 0 });
    const rows = sheetRows(sheet(sh)!);
    let hdr;
    try { hdr = header(rows, "% Complete", sh); } catch { issue(`sheet "${sh}" has no "% Complete" column: skipped`); continue; }
    const { at, h } = hdr;
    let parents: [string | null, string | null] = [null, null];
    for (const r of rows.slice(at + 1)) {
      if (!r.slice(0, 14).some((x) => !blank(x))) continue;
      const first = s(r[0]);
      const rowNo = isNum(r[0]) ? (r[0] as number) : null;
      if (rowNo === null) {
        if (!first || first.startsWith("⌂") || first === "#" || first === "S.No") continue;
        let lvl = 1;
        if (/^G\d+\.[A-Z]/.test(first) || /^[A-Z]{1,3}\.\d+\s/.test(first)) lvl = 2;
        if (mc !== "PS" && mc !== "SD") lvl = 1;
        const title = first.replace(/\s+/g, " ").slice(0, 200);
        // Keyed by module + heading text, so a re-import finds the same section.
        let key = `${safe(mc)}-S-${safe(title.toLowerCase())}`;
        if (sectionKeys.has(key)) { issue("same section heading twice in a plan sheet"); let n = 2; while (sectionKeys.has(`${key}-${n}`)) n++; key = `${key}-${n}`; }
        sectionKeys.add(key);
        out.tasks.push({ key, parentKey: lvl === 2 ? parents[0] : null, moduleCode: mc, kind: "SECTION", srcRowNo: null, activityCode: null, gapCodes: [], milestoneCode: null,
          title, detail: null, ownerName: null, plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", sourceStatus: null, custom: {}, itemType: "TASK", lifecycleStep: null });
        if (lvl === 1) parents = [key, null]; else parents[1] = key;
        continue;
      }
      const act = s(get(r, h, "Activity", "Activity/Module", "FRD", "FRD Document Title"));
      const sub = s(get(r, h, "Sub-step / detail"));
      let gap = s(get(r, h, "Gap ID", "GAP ID"));
      const acode = act?.match(/^([A-Z]{2,5}(?:-[A-Z]{2,4})?-\d{2,3}[A-Z]?|[A-Z]{1,2}\d*\.[A-Z0-9.]+\d)\b/)?.[1] ?? null;
      if (gap && !/\d/.test(gap)) gap = null;
      const mlabel = s(get(r, h, "Milestone"));
      const mcode = mlabel ? MS_MAP[mlabel] ?? null : null;
      if (mlabel && !mcode) issue(`unmapped milestone label "${mlabel}" in ${sh}`);
      const raw = s(get(r, h, "Status"));
      const pctCell = get(r, h, "% Complete");
      const pct = isNum(pctCell) ? (pctCell as number) : null;
      let status: TaskStatus | null = raw ? (raw in ST_MAP ? ST_MAP[raw] : "NOT_STARTED") : null;
      if (raw === "Overdue" || (raw && !(raw in ST_MAP))) status = (pct ?? 0) > 0 ? "IN_PROGRESS" : "NOT_STARTED";
      if (raw && !(raw in ST_MAP)) issue(`non-standard status "${raw}" in ${sh}`);
      if (status === "COMPLETE" && pct !== null && pct < 1) issue("Complete but % < 100");
      const ps = d(get(r, h, "Planned Start", "Start"));
      const pe = d(get(r, h, "Planned End", "End"));
      if (!ps || !pe) issue(`missing planned dates (${sh})`);
      const codes: string[] = [];
      for (const m of (gap ?? "").matchAll(/(?:([A-Z]{2,4}\d{2}):)?\b([A-Z]{2,4}(?:-[A-Z]{2,4})*-\d{2,3})\b/g)) {
        if (ensureGap(m[2], mc, act)) codes.push(m[2]);
      }
      if (gap && codes.length > 1) issue("task linked to several gaps (many-to-many)");
      if (gap && !codes.length) issue("gap cell with no parsable gap code");
      const msCode = msKey(st, mcode);
      const custom: Record<string, string> = {};
      for (const c of CF) {
        const v = get(r, h, c);
        if (!blank(v)) {
          const l = CF_LABEL[c] ?? c;
          const sl = slot.get(l);
          if (sl) custom[String(sl)] = d(v) ?? s(v) ?? "";
        }
      }
      const title = (act ?? sub ?? `Row ${rowNo}`).slice(0, 200);
      // A status of null (blank cell) follows the % column.
      const finalStatus: TaskStatus = status ?? ((pct ?? 0) >= 1 ? "COMPLETE" : (pct ?? 0) > 0 ? "IN_PROGRESS" : "NOT_STARTED");
      out.tasks.push({
        key: `${safe(mc)}-R${rowNo}`, parentKey: parents[1] ?? parents[0], moduleCode: mc, kind: "TASK", srcRowNo: rowNo, activityCode: acode, gapCodes: codes,
        milestoneCode: msCode, title, detail: act ? sub : null, ownerName: s(get(r, h, "Owner", "Owner / Resp.")),
        plannedStart: ps, plannedEnd: pe, actualStart: d(get(r, h, "Actual Start")), actualEnd: d(get(r, h, "Actual End")),
        pct: Math.max(0, Math.min(1, pct ?? (finalStatus === "COMPLETE" ? 1 : 0))), status: finalStatus, sourceStatus: raw, custom, itemType: "TASK", lifecycleStep: null,
      });
      for (const c of codes) { const g = gaps.get(c)!; if (msCode && !g.milestone) g.milestone = { streamKey: st, code: msCode }; }
    }
  }
  // A duplicate S.No in one sheet would collide on key: keep the first, number the rest.
  const seen = new Set<string>();
  for (const t of out.tasks) {
    if (seen.has(t.key)) {
      issue("duplicate row number in a plan sheet");
      let n = 2;
      while (seen.has(`${t.key}-${n}`)) n++;
      t.key = `${t.key}-${n}`;
    }
    seen.add(t.key);
  }

  // ---------------------------------------------------------------- Gap register
  const gr = rowsOf("Gaps");
  if (gr) {
    const { at, h } = header(gr, "Gap ID", "Gaps");
    const known = new Set(out.modules.map((m) => m.code));
    for (const r of gr.slice(at + 1)) {
      const code = s(get(r, h, "Gap ID"));
      if (!code || !isNum(r[0])) continue;
      const mod = s(get(r, h, "Module")) ?? "MISC";
      // Prefer the register's module; else the gap code's prefix (HCM-RD-01 -> HCM) when that is a module.
      const prefix = code.split("-")[0];
      const modcode = GAP_MODULE[mod] ?? (known.has(mod) ? mod : HCM_AREAS.includes(mod) ? "HCM" : known.has(prefix) ? prefix : mod);
      const g = ensureGap(code, modcode, s(get(r, h, "Gap / requirement")))!;
      g.title = s(get(r, h, "Gap / requirement")) ?? g.title;
      g.gapType = s(get(r, h, "Gap type"));
      g.owner = s(get(r, h, "Owner"));
      g.deliveredBy = s(get(r, h, "Delivered by (plan activity)"));
      g.due = d(get(r, h, "Due"));
      g.sourceStatus = s(get(r, h, "Status"));
      g.stage = GSTAGE[g.sourceStatus ?? ""] ?? "NOT_STARTED";
    }
  }
  // Gap stage from linked tasks when the register says nothing
  for (const g of gaps.values()) {
    if (g.sourceStatus !== null) continue;
    const ts = out.tasks.filter((t) => t.gapCodes.includes(g.gapCode));
    if (!ts.length) continue;
    if (ts.every((t) => t.status === "COMPLETE")) g.stage = "DEV_DONE";
    else if (ts.some((t) => t.pct > 0)) g.stage = "IN_DEV";
  }
  out.gaps = [...gaps.values()];
  const modCodes = new Set(out.modules.map((m) => m.code));
  for (const g of out.gaps) {
    if (!modCodes.has(g.moduleCode)) {
      issue(`gap module ${g.moduleCode} has no plan sheet: module created without tasks`);
      modCodes.add(g.moduleCode);
      out.modules.push({ code: g.moduleCode, name: g.moduleCode, streamKey: streams[0].key, sourceSheet: null, weightPct: 0 });
    }
  }

  /** A module referenced by the registers but without a plan sheet: created (no tasks) so nothing is dropped. */
  const ensureModule = (code: string, name = code) => {
    if (!modCodes.has(code)) {
      modCodes.add(code);
      out.modules.push({ code, name, streamKey: streams[0].key, sourceSheet: null, weightPct: 0 });
    }
    return code;
  };

  // ---------------------------------------------------------------- dependencies, risks, open items, deliverables
  const dep = rowsOf("Dependencies");
  if (dep) {
    const { at, h } = header(dep, "GAP ID", "Dependencies");
    for (const r of dep.slice(at + 1)) {
      if (!isNum(r[0])) continue;
      const items = s(get(r, h, "Items covered")) ?? "";
      out.dependencies.push({
        no: r[0] as number, stream: s(get(r, h, "Stream")), module: s(get(r, h, "Module")), description: s(get(r, h, "GAP ID")), itemsCovered: items || null,
        linkedGapCodes: [...items.matchAll(/\b[A-Z]{2,4}-\d{3}\b/g)].map((m) => m[0]), requestType: s(get(r, h, "Type of request")),
        internalOwner: s(get(r, h, "Orane consultant")), customerOwner: s(get(r, h, "EEP owner")), raisedOn: d(get(r, h, "Raised with EEP on")),
        status: (s(get(r, h, "Status")) ?? "Open").toUpperCase() === "CLOSED" ? "CLOSED" : "OPEN", log: s(get(r, h, "Latest update")),
      });
    }
  }
  const rk = rowsOf("Risks");
  if (rk) {
    const { at, h } = header(rk, "Severity", "Risks");
    for (const r of rk.slice(at + 1)) {
      if (!isNum(r[0])) continue;
      out.risks.push({ no: r[0] as number, area: s(r[1]), module: s(r[2]), title: s(get(r, h, "Risk / issue")) ?? "(untitled risk)", severity: s(get(r, h, "Severity")),
        impact: s(get(r, h, "Impact")), mitigation: s(get(r, h, "Mitigation / action")), ownerName: s(get(r, h, "Owner")), status: s(get(r, h, "Status")) ?? "Open" });
    }
  }
  const oi = rowsOf("Open Items");
  if (oi) {
    let h: string[] | null = null;
    let block = ""; // the sheet repeats OI-01.. per module block ("PROJECT SYSTEM (PS) · 32 rows"), so the key carries the block
    for (const r of oi) {
      if (r[0] === "OI ID") { h = r.map((c) => s(c) ?? ""); continue; }
      const id = s(r[0]);
      // merged title cells come back from ExcelJS with the same text in every merged column
      if (id && /·/.test(id) && r.slice(1).every((c) => s(c) == null || s(c) === id)) {
        const head = id.split("·")[0].trim();
        block = (head.match(/\(([A-Z0-9&]+)\)/)?.[1] ?? head.split(/\s+/)[0]).toUpperCase();
        continue;
      }
      if (h && id && /^OI-/.test(id))
        out.openItems.push({ key: block ? `${block}-${id}` : id, area: s(get(r, h, "Area")), title: s(get(r, h, "Open Item")) ?? id, impact: s(get(r, h, "Impact if not closed")),
          owner: s(get(r, h, "Owner")), neededBy: d(get(r, h, "Needed By")) ?? s(get(r, h, "Needed By")), linkedGapCode: s(get(r, h, "Linked FRD Gap")), status: s(get(r, h, "Status")) ?? "Open" });
    }
  }
  const dl = rowsOf("Deliverables");
  if (dl) {
    const { at, h } = header(dl, "Deliverable ID", "Deliverables");
    for (const r of dl.slice(at + 1)) {
      const id = s(r[0]);
      if (!id || !/^[A-Z]+-M\d/.test(id)) continue;
      const st = streams.find((x) => s(r[1])?.startsWith(x.prefix))?.key ?? null;
      out.deliverables.push({ key: id, streamKey: st, milestoneCode: st ? msKey(st, s(r[2])) : null, title: s(get(r, h, "Contract deliverable")) ?? id,
        planLink: s(get(r, h, "Plan link")), buildStatus: s(get(r, h, "Build status")), customerSignoff: s(get(r, h, "EEP sign-off")), evidence: s(get(r, h, "Evidence (link)")) });
    }
  }

  // ---------------------------------------------------------------- RICEFW lifecycle + objects (as DEV_OBJECT tasks in their module)
  const dom = rowsOf("RICEF Domain Values");
  if (dom) {
    const steps = dom.slice(1).filter((r) => r[0] && /^\d{2}\s*-/.test(String(r[0]))).map((r) => {
      const t = String(r[0]);
      return { code: t.slice(0, 2), label: t.slice(t.indexOf("-") + 1).trim(), pct: num(r[2]), exit_criteria: s(r[3]) };
    });
    if (steps.length) out.lifecycle = { itemType: "DEV_OBJECT", steps };
  }
  const ric = rowsOf("RICEFW Register_NEW") ?? rowsOf("RICEFW Register");
  if (ric) {
    const { at, h } = header(ric, "RICEFW ID", "RICEFW Register");
    const byName = new Map(out.modules.map((m) => [m.name.toLowerCase(), m.code]));
    const modOf = (name: string | null) => {
      if (!name) return null;
      const code = name.match(/\(([A-Z]{2,5})\)/)?.[1];
      if (code && modCodes.has(code)) return code;
      if (modCodes.has(name.toUpperCase())) return name.toUpperCase();
      const low = name.toLowerCase();
      for (const [n, c] of byName) if (low === n || low.startsWith(n) || n.startsWith(low)) return c;
      return name.startsWith("Finance") ? "FIN" : name.includes("HCM") ? "HCM" : null;
    };
    let n = 0;
    for (const r of ric.slice(at + 1)) {
      const rid = s(get(r, h, "RICEFW ID"));
      if (!rid) continue;
      let mod = modOf(s(get(r, h, "Module")));
      if (!mod) { issue("RICEFW object with no known module: put under RICEFW"); mod = ensureModule("RICEFW", "RICEFW (Module Not Set)"); }
      const stepText = s(get(r, h, "Issue Status"));
      const step = stepText?.slice(0, 2) ?? "01";
      const stepPct = out.lifecycle?.steps.find((x) => x.code === step)?.pct ?? 0;
      const mg = num(get(r, h, "Mgmt %"));
      const status: TaskStatus = step === "12" ? "COMPLETE" : step === "01" ? "NOT_STARTED" : "IN_PROGRESS";
      const gapCode = s(get(r, h, "GAP ID"));
      const streamKey = out.modules.find((m) => m.code === mod)!.streamKey;
      out.tasks.push({
        key: `RICEFW-${safe(rid)}`, parentKey: null, moduleCode: mod, kind: "TASK", srcRowNo: 100_000 + ++n, activityCode: rid,
        gapCodes: gapCode && gaps.has(gapCode) ? [gapCode] : [], milestoneCode: msKey(streamKey, s(get(r, h, "Milestone"))),
        title: objectTitle(s(get(r, h, "Type name")), s(get(r, h, "Description")), rid), detail: s(get(r, h, "History Log")),
        ownerName: [s(get(r, h, "Functional Consultant")), s(get(r, h, "ABAP Consultant"))].filter(Boolean).join(" / ") || null,
        plannedStart: d(get(r, h, "Planned Start")), plannedEnd: d(get(r, h, "Plan End")), actualStart: d(get(r, h, "Actual Start")), actualEnd: d(get(r, h, "Actual End")),
        pct: Math.max(0, Math.min(1, mg ?? stepPct ?? 0)), status, sourceStatus: stepText, custom: { [String(slot.get("RICEFW ID") ?? 1)]: rid },
        itemType: "DEV_OBJECT", lifecycleStep: step,
      });
    }
  }

  // ---------------------------------------------------------------- resources, scope, module weights, milestone dates
  const res = sheet("Resources EEP");
  if (res) {
    const rows = sheetRows(res);
    const h = rows[0].map((c) => s(c) ?? "");
    rows.slice(1).forEach((r, i) => {
      const name = s(get(r, h, "Resource Name"));
      if (!name) return;
      const a = num(get(r, h, "Allocation %"));
      out.resources.push({ key: `RES-${String(i + 1).padStart(3, "0")}`, name, resourceType: s(get(r, h, "Resource Type (Regular / Freelancer)")),
        designation: s(get(r, h, "Module")), location: s(get(r, h, "Location (Office, Client,Remote, Hybrid)")), allocationPct: a === null ? null : Math.round(a * 100) });
    });
  }
  const sc = rowsOf("Detailed Scope");
  const scopeCount: Record<string, number> = {};
  if (sc) {
    const { at, h } = header(sc, "Scope item", "Detailed Scope");
    for (const r of sc.slice(at + 1)) {
      if (!isNum(r[0])) continue;
      const m = s(get(r, h, "Module")) ?? "MISC";
      let mc = SCOPE_MODULE[m] ?? m;
      if (!modCodes.has(mc)) {
        issue(`scope module ${mc} has no plan sheet: module created without tasks`);
        mc = ensureModule(mc.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "MISC", mc);
      }
      scopeCount[mc] = (scopeCount[mc] ?? 0) + 1;
      const st = (s(get(r, h, "Status (Open / Closed)")) ?? "Open").toUpperCase();
      out.scopeItems.push({ key: `SC-${String(r[0]).padStart(4, "0")}`, moduleCode: mc, processArea: s(get(r, h, "Process area")), processCode: s(get(r, h, "Reference")),
        title: s(get(r, h, "Scope item")) ?? "(untitled)", detail: s(get(r, h, "Detail")), type: s(get(r, h, "Type")), ownerName: s(get(r, h, "Owner")),
        source: (s(get(r, h, "Source (Contract / Add-in)")) ?? "").toLowerCase().includes("add") ? "ADD_IN" : "CONTRACT", status: st.startsWith("CLOSED") ? "CLOSED" : "OPEN" });
    }
  }
  for (const st of streams) {
    const mods = out.modules.filter((m) => m.streamKey === st.key);
    const tot = mods.reduce((a, m) => a + (scopeCount[m.code] ?? 0), 0);
    for (const m of mods) m.weightPct = tot ? Math.round((1000 * (scopeCount[m.code] ?? 0)) / tot) / 10 : Math.round(1000 / mods.length) / 10;
  }
  for (const m of out.milestones) {
    const ends = out.tasks
      .filter((t) => t.milestoneCode === m.code && t.plannedEnd && out.modules.find((x) => x.code === t.moduleCode)?.streamKey === m.streamKey)
      .map((t) => t.plannedEnd!);
    if (ends.length) m.due = ends.sort().at(-1)!;
  }
  return out;
}

/** Headline counts for the preview screen. */
export function summarize(p: ParsedProgram) {
  return {
    streams: p.streams.length, modules: p.modules.length, milestones: p.milestones.length,
    sections: p.tasks.filter((t) => t.kind === "SECTION").length,
    tasks: p.tasks.filter((t) => t.kind === "TASK" && t.itemType === "TASK").length,
    devObjects: p.tasks.filter((t) => t.itemType === "DEV_OBJECT").length,
    gaps: p.gaps.length, dependencies: p.dependencies.length, risks: p.risks.length, openItems: p.openItems.length,
    deliverables: p.deliverables.length, scopeItems: p.scopeItems.length, resources: p.resources.length + (p.resourceRows?.length ?? 0),
    members: p.members?.length ?? 0,
  };
}
