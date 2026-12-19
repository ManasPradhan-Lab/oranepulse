import ExcelJS from "exceljs";
import { requireUser } from "@/lib/auth";
import { isoDate } from "@/lib/dates";
import { canExportLists } from "@/lib/listExport";
import { xlsxResponse } from "@/server/export/taskSheet";

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const MAX_ROWS = 20000, MAX_COLS = 60, MAX_CELL = 2000;

/** One cell's text as a real Excel value: dates, whole percentages, plain numbers, else text. */
function cell(raw: string): { v: string | number | Date | null; fmt?: string } {
  const t = raw.trim();
  if (!t || t === "—") return { v: null };
  const d = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(t);
  if (d && MONTHS.includes(d[2].toLowerCase())) return { v: new Date(Date.UTC(+d[3], MONTHS.indexOf(d[2].toLowerCase()), +d[1])), fmt: "dd mmm yyyy" };
  if (/^-?\d+(\.\d+)?%$/.test(t)) return { v: parseFloat(t) / 100, fmt: "0%" };
  if (/^-?\d{1,3}(,\d{2,3})*(\.\d+)?$|^-?\d+(\.\d+)?$/.test(t) && !/^0\d/.test(t)) return { v: Number(t.replace(/,/g, "")) };
  return { v: t };
}

/**
 * Excel of whatever list table the user is looking at (src/components/SortableTables.tsx sends the visible,
 * filtered and sorted rows). The rows are already what this user's page showed them, so this adds no access;
 * it only checks that the user may download (Program/Delivery Manager and above).
 */
export async function POST(req: Request) {
  const user = await requireUser();
  if (!canExportLists(user)) return new Response("Not allowed", { status: 403 });
  const body = (await req.json().catch(() => null)) as { title?: unknown; headers?: unknown; rows?: unknown } | null;
  if (!body || !Array.isArray(body.headers) || !Array.isArray(body.rows)) return new Response("Bad request", { status: 400 });
  const str = (x: unknown) => String(x ?? "").slice(0, MAX_CELL);
  const headers = body.headers.slice(0, MAX_COLS).map(str);
  const rows = body.rows.slice(0, MAX_ROWS).map((r) => (Array.isArray(r) ? r.slice(0, MAX_COLS).map(str) : []));
  const title = str(body.title).replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "List";

  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  wb.created = new Date();
  const ws = wb.addWorksheet(title, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(headers);
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5F5FC" } };
  const widths = headers.map((h) => Math.max(10, h.length + 4));
  for (const r of rows) {
    const cells = r.map(cell);
    const row = ws.addRow(cells.map((c) => c.v));
    cells.forEach((c, i) => {
      if (c.fmt) row.getCell(i + 1).numFmt = c.fmt;
      widths[i] = Math.min(60, Math.max(widths[i] ?? 10, (r[i] ?? "").length + 2));
    });
  }
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  if (headers.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return xlsxResponse(buf, `Orane-Pulse-${title}-${isoDate(new Date())}.xlsx`);
}
