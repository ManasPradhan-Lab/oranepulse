// Master template sheet definitions (pure, no DB): Program, Streams, Modules, Milestones, Team, Resources.
// Same columns as the Setup grids (src/lib/setupColumns.ts). Data comes from masterSheets.ts.
import type ExcelJS from "exceljs";
import { SETUP_COLUMNS, type SetupKind } from "@/lib/setupColumns";

export type Val = string | number | Date | null;

/** Program sheet: one field per row (Field | Value). Money fields only for roles that may see money. */
export const PROGRAM_FIELDS: { key: string; label: string; note: string; money?: boolean; kind?: "date" | "number" }[] = [
  { key: "name", label: "Program Name", note: "Name of the program." },
  { key: "customer", label: "Customer", note: "Customer name (created if new)." },
  { key: "start", label: "Start", kind: "date", note: "Program start date." },
  { key: "end", label: "End", kind: "date", note: "Program end (go-live) date." },
  { key: "currency", label: "Currency", note: "3 letters, e.g. INR or USD." },
  { key: "contractValue", label: "Contract Value", kind: "number", money: true, note: "Total contract value in the program's currency." },
  { key: "budgetCost", label: "Budget Cost", kind: "number", money: true, note: "Optional. Planned cost." },
  { key: "targetMarginPct", label: "Target Margin %", kind: "number", money: true, note: "Optional. Default 25." },
  { key: "finance.paymentModel", label: "Payment Model", money: true, note: "Milestone-Wise, One-Time, Monthly, Time and Material or Custom." },
  { key: "finance.advancePct", label: "Advance %", kind: "number", money: true, note: "Optional. Paid at the start." },
  { key: "finance.retentionPct", label: "Retention %", kind: "number", money: true, note: "Optional. Held back, released at the end." },
  { key: "finance.paymentTermsDays", label: "Payment Terms (Days)", kind: "number", money: true, note: "Days after the milestone or date. Default 30." },
  { key: "finance.oneTimeOn", label: "One-Time Payment Falls On", money: true, note: "Start, End or Date (one-time payment only)." },
  { key: "finance.oneTimeDate", label: "One-Time Payment Date", kind: "date", money: true, note: "When it falls on a date." },
];
export const PAYMENT_WORDS: Record<string, string> = { MILESTONE: "Milestone-Wise", ONE_TIME: "One-Time", MONTHLY: "Monthly", TM: "Time and Material", CUSTOM: "Custom" };
export const ONE_TIME_WORDS: Record<string, string> = { START: "Start", END: "End", DATE: "Date" };

export const RESOURCE_SHEET: [string, string][] = [
  ["Name *", "Person's full name."],
  ["Email", "Work email. Matches an existing resource or Pulse user."],
  ["Employee ID", "Company employee number. Matches an existing resource."],
  ["Phone", "Optional."],
  ["Designation", "e.g. SAP MM Consultant."],
  ["Type", "Employee, Contractor or Customer."],
  ["Location", "e.g. Addis Ababa, Remote."],
  ["Joined On", "Date."],
  ["Weekly Hours", "Contracted hours a week, e.g. 40."],
  ["Module Code", "Module the person works in on this program."],
  ["Allocation %", "Share of the person's time on this program, e.g. 100. Blank = 100."],
  ["General Management", "Organization (or Yes) = organization-level overhead: all programs, no allocation. Project = project-level overhead: allocated here without a module, this program carries the cost. Neither fills a timesheet. No = off. Blank = unchanged."],
];
export const TEAM_SHEET: [string, string][] = [
  ["Email *", "Email of an existing Pulse user (others ask through Request Access first)."],
  ["Role *", "Program Manager, Delivery Manager, Module Lead, Engineer, Contractor, Customer Sponsor, Customer PM or Customer Resource."],
];
export const setupSheet = (k: SetupKind): [string, string][] => SETUP_COLUMNS[k].map((c) => [c.required ? `${c.label} *` : c.label, c.note]);


/** Row values for a setup sheet, in its column order (numbers as numbers, dates as dates). */
export function setupValues(k: SetupKind, o: Record<string, unknown>): Val[] {
  return SETUP_COLUMNS[k].map((c) => {
    const v = o[c.key];
    if (v == null || v === "") return null;
    if (v instanceof Date) return v;
    if (c.kind === "number") { const n = Number(v); return Number.isFinite(n) ? n : String(v); }
    return String(v);
  });
}

/** Program sheet rows (Field | Value | Note). */
export function addProgramSheet(wb: ExcelJS.Workbook, data: Record<string, Val> | null, money: boolean) {
  const ws = wb.addWorksheet("Program");
  ws.columns = [{ header: "Field", key: "f", width: 28 }, { header: "Value", key: "v", width: 34 }, { header: "Note", key: "n", width: 70 }];
  ws.getRow(1).font = { bold: true };
  for (const f of PROGRAM_FIELDS.filter((x) => money || !x.money)) {
    const r = ws.addRow([f.label, data?.[f.key] ?? null, f.note]);
    if (f.kind === "date") r.getCell(2).numFmt = "dd mmm yyyy";
    r.getCell(3).font = { color: { argb: "FF6B778C" } };
  }
  return ws;
}
