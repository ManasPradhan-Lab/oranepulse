import "server-only";
// Spreadsheet import and templates for every register (Manas: every import offers a downloadable template).
// Reads .xlsx and .csv; headers match a column's label or key, case and spacing ignored, in any order.
import ExcelJS from "exceljs";
import { parseCsv } from "./csv";

export type Column = { key: string; label: string; note?: string; required?: boolean; example?: string };
export type Row = Record<string, string>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("error" in v) return "";
  }
  return String(v);
}

/** Reads the first sheet (or the one named `sheet`) into rows keyed by column key. Unknown columns are ignored. */
export async function readTable(file: File, columns: Column[], sheet?: string): Promise<{ rows: Row[]; missing: string[] }> {
  let grid: string[][];
  if (/\.csv$/i.test(file.name) || file.type === "text/csv") grid = parseCsv(await file.text());
  else if (/\.xlsx$/i.test(file.name)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await file.arrayBuffer()) as ArrayBuffer);
    const ws = (sheet && wb.getWorksheet(sheet)) || wb.worksheets[0];
    grid = [];
    ws?.eachRow({ includeEmpty: false }, (r) => {
      const vals: string[] = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellText(r.getCell(c).value).trim());
      grid.push(vals);
    });
  } else throw new Error("Upload an .xlsx or .csv file.");
  if (!grid.length) return { rows: [], missing: columns.filter((c) => c.required).map((c) => c.label) };
  const head = grid[0].map((h) => norm(h));
  const idx = new Map<string, number>();
  for (const c of columns) {
    const i = head.findIndex((h) => h === norm(c.label) || h === norm(c.key));
    if (i >= 0) idx.set(c.key, i);
  }
  const missing = columns.filter((c) => c.required && !idx.has(c.key)).map((c) => c.label);
  const rows = grid.slice(1).map((r) => Object.fromEntries(columns.map((c) => [c.key, idx.has(c.key) ? String(r[idx.get(c.key)!] ?? "").trim() : ""])));
  return { rows: rows.filter((r) => Object.values(r).some((v) => v)), missing };
}

/** An .xlsx template: the data sheet with headers (and one example row), plus a Notes sheet explaining each column. */
export async function buildTemplate(title: string, columns: Column[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.addRow(columns.map((c) => c.label));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5F5FC" } };
  if (columns.some((c) => c.example)) ws.addRow(columns.map((c) => c.example ?? ""));
  ws.columns.forEach((col, i) => { col.width = Math.max(14, Math.min(48, (columns[i].label.length + 4) * 1.2)); });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const notes = wb.addWorksheet("Notes");
  notes.addRow(["Column", "Required", "What to enter"]).font = { bold: true };
  for (const c of columns) notes.addRow([c.label, c.required ? "Yes" : "", c.note ?? ""]);
  notes.addRow([]);
  notes.addRow(["Dates", "", "Any of: 18/12/2026, 18-Dec-2026, 2026-12-18, or 1812 for 18 Dec this year. Delete the example row before importing."]);
  notes.getColumn(1).width = 28; notes.getColumn(3).width = 90;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
