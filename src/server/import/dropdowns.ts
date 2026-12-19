// Dropdowns in the downloaded plan (Manas, 19 Dec: "a proper dropdown if something is selectable, like milestone,
// module name"). The choices sit on a hidden "Lists" sheet; each selectable column gets an Excel list validation
// pointing at its list. Fixed choices (Status, Type, Role) refuse other values; choices that may grow in the same file
// (a new stream, module or milestone, or several owners "A / B") only warn or inform, so the upload can still add them.
// Pure (no database): tested in tests/planDropdowns.test.ts.
import type ExcelJS from "exceljs";

export type ListName = "Streams" | "Module Codes" | "Module Names" | "Milestones" | "Owners" | "Status" | "Type" | "Roles" | "Resource Types";
export type PlanLists = Record<ListName, string[]>;
type Style = "stop" | "warning" | "information";

/** Which column of which sheet uses which list. Headers are matched without the trailing " *". */
export const DROPDOWNS: { sheet: string; column: string; list: ListName; style: Style }[] = [
  { sheet: "Tasks", column: "Type", list: "Type", style: "stop" },
  { sheet: "Tasks", column: "Stream", list: "Streams", style: "warning" },
  { sheet: "Tasks", column: "Module Code", list: "Module Codes", style: "warning" },
  { sheet: "Tasks", column: "Module Name", list: "Module Names", style: "warning" },
  { sheet: "Tasks", column: "Milestone", list: "Milestones", style: "warning" },
  { sheet: "Tasks", column: "Owner", list: "Owners", style: "information" },
  { sheet: "Tasks", column: "Status", list: "Status", style: "stop" },
  { sheet: "Modules", column: "Stream", list: "Streams", style: "warning" },
  { sheet: "Modules", column: "Parent Module Code", list: "Module Codes", style: "warning" },
  { sheet: "Modules", column: "Module Lead", list: "Owners", style: "information" },
  { sheet: "Milestones", column: "Stream", list: "Streams", style: "warning" },
  { sheet: "Milestones", column: "Module Code", list: "Module Codes", style: "warning" },
  { sheet: "Team", column: "Role", list: "Roles", style: "stop" },
  { sheet: "Resources", column: "Module Code", list: "Module Codes", style: "warning" },
  { sheet: "Resources", column: "Type", list: "Resource Types", style: "warning" },
];

const MESSAGE: Record<Style, string> = {
  stop: "Pick a value from the list.",
  warning: "Not in the list. Keep it only if you are adding it (it is created on upload).",
  information: "Not a Pulse user or resource of this program. Several people: \"A / B\".",
};
const plain = (h: unknown) => String(h ?? "").replace(/\s*\*\s*$/, "").trim().toLowerCase();
/** Column letter(s) of a 1-based column number. */
export const colLetter = (n: number): string => (n > 26 ? colLetter(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** Adds the hidden Lists sheet and the validations. Validations cover the filled rows plus room to add `spare` rows. */
export function addDropdowns(wb: ExcelJS.Workbook, lists: PlanLists, spare = 1000) {
  const names = Object.keys(lists) as ListName[];
  const ls = wb.addWorksheet("Lists", { state: "hidden" });
  ls.columns = names.map((n) => ({ header: n, key: n, width: 30 }));
  const clean = Object.fromEntries(names.map((n) => [n, [...new Set(lists[n].map((x) => x.trim()).filter(Boolean))].slice(0, 2000)])) as PlanLists;
  const tall = Math.max(0, ...names.map((n) => clean[n].length));
  for (let i = 0; i < tall; i++) ls.addRow(names.map((n) => clean[n][i] ?? null));
  const ref = (n: ListName) => { const c = colLetter(names.indexOf(n) + 1); return `Lists!$${c}$2:$${c}$${Math.max(2, clean[n].length + 1)}`; };

  const added: string[] = [];
  for (const d of DROPDOWNS) {
    const ws = wb.getWorksheet(d.sheet);
    if (!ws || !clean[d.list].length) continue;
    const head = ws.getRow(1).values as unknown[];
    const at = head.findIndex((h) => plain(h) === plain(d.column));
    if (at < 1) continue;
    const c = colLetter(at);
    const last = Math.max(ws.rowCount, 1) + spare;
    (ws as unknown as { dataValidations: { add(a: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(`${c}2:${c}${last}`, {
      type: "list", allowBlank: true, formulae: [ref(d.list)], showErrorMessage: true, errorStyle: d.style,
      errorTitle: d.column, error: MESSAGE[d.style],
    });
    added.push(`${d.sheet}!${c}`);
  }
  return added;
}
