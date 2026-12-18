import "server-only";
// Excel export of task lists (Plan Grid views and the Tasks page). Real Excel dates and % values, frozen header,
// filters on, sections bold, subtasks indented and grouped (Excel outline) so the file reads like the screen.
import ExcelJS from "exceljs";

export type SheetCol = { key: string; label: string; width?: number; type?: "text" | "date" | "pct" | "number" };
export type SheetRow = { values: Record<string, string | number | null | undefined>; depth?: number; section?: boolean };

const asDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T00:00:00Z") : null);

export async function taskSheet(title: string, cols: SheetCol[], rows: SheetRow[], note?: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  wb.created = new Date();
  const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Tasks", { views: [{ state: "frozen", ySplit: 1 }], properties: { outlineLevelRow: 2 } });
  ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: c.width ?? (c.type === "date" ? 13 : c.type === "pct" ? 8 : Math.max(12, Math.min(60, c.label.length + 6))) }));
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5F5FC" } };
  for (const r of rows) {
    const row = ws.addRow(cols.map((c) => {
      const v = r.values[c.key];
      if (v == null || v === "") return null;
      if (c.type === "date") return asDate(v) ?? v;
      if (c.type === "pct" || c.type === "number") return typeof v === "number" ? v : Number(v);
      return v;
    }));
    if (r.section) row.font = { bold: true };
    if (r.depth) { row.outlineLevel = Math.min(7, r.depth); const t = cols.findIndex((c) => c.key === "title"); if (t >= 0) row.getCell(t + 1).alignment = { indent: r.depth * 2 }; }
  }
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === "date") col.numFmt = "dd mmm yyyy";
    if (c.type === "pct") col.numFmt = "0%";
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  if (note) { const n = wb.addWorksheet("About"); n.addRow([note]); n.addRow([`Exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from Orane Pulse.`]); n.getColumn(1).width = 120; }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const xlsxResponse = (buf: Buffer, filename: string) =>
  new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]+/g, "-")}"`,
      "Cache-Control": "no-store",
    },
  });
