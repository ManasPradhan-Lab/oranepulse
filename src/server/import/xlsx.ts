// Small helpers over exceljs: every cell becomes a plain value (string | number | Date | null),
// whatever Excel stored (formula result, rich text, hyperlink, shared string).
import ExcelJS from "exceljs";

export type Cell = string | number | boolean | Date | null;
export type Row = Cell[];

export function plain(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if ("result" in o) return plain(o.result as ExcelJS.CellValue); // formula
    if ("richText" in o && Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join("");
    if ("text" in o) return plain(o.text as ExcelJS.CellValue); // hyperlink
    if ("error" in o) return null;
  }
  return null;
}

export async function loadWorkbook(buf: ArrayBuffer | Buffer) {
  const wb = new ExcelJS.Workbook();
  // exceljs' typings want its own Buffer type; both shapes load fine.
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  return wb;
}

/** All rows of a sheet as 0-indexed arrays of plain values (row 1 first). */
export function sheetRows(ws: ExcelJS.Worksheet): Row[] {
  const out: Row[] = [];
  const width = ws.columnCount;
  for (let i = 1; i <= ws.rowCount; i++) {
    const r = ws.getRow(i);
    const row: Row = new Array(width).fill(null);
    r.eachCell({ includeEmpty: false }, (c, col) => { if (col <= width) row[col - 1] = plain(c.value); });
    out.push(row);
  }
  return out;
}

/** Trimmed text or null. */
export function s(v: Cell | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return isoDay(v);
  const t = String(v).trim();
  return t || null;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** ISO date for a date cell, else null (text like "Before UAT" stays text elsewhere). */
export const d = (v: Cell | undefined) => (v instanceof Date && !isNaN(v.getTime()) ? isoDay(v) : null);
export const num = (v: Cell | undefined) => (typeof v === "number" && isFinite(v) ? v : null);

/** Finds the header row (within the first 7) that contains `need`; returns its 0-based index and the header texts. */
export function header(rows: Row[], need: string, sheet = ""): { at: number; h: string[] } {
  for (let k = 0; k < Math.min(7, rows.length); k++) {
    const h = rows[k].map((c) => s(c) ?? "");
    if (h.includes(need)) return { at: k, h };
  }
  throw new Error(`Sheet "${sheet}" has no "${need}" column in its first 7 rows.`);
}

/** Value of the first named column that exists. */
export function get(r: Row, h: string[], ...names: string[]): Cell {
  for (const n of names) {
    const i = h.indexOf(n);
    if (i >= 0 && i < r.length) return r[i];
  }
  return null;
}
