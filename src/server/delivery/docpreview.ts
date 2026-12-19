import "server-only";
// Read-only HTML previews of vault files the browser cannot show by itself (Word, Excel, CSV, text) and print pages
// for images. The HTML is served with a CSP that blocks every script, so nothing in a file can run.
import ExcelJS from "exceljs";

export type PreviewKind = "pdf" | "image" | "html" | "none";

const ext = (fileName: string) => fileName.split(".").pop()?.toLowerCase() ?? "";

/** How the explorer shows this file: the browser's own PDF/image viewer, our HTML preview, or not at all. */
export function previewKind(fileName: string, mime: string): PreviewKind {
  if (mime === "application/pdf") return "pdf";
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return "image";
  if (["docx", "xlsx", "csv", "txt"].includes(ext(fileName))) return "html";
  return "none";
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const MAX_ROWS = 1000;
const MAX_COLS = 60;

function table(rows: string[][]) {
  if (!rows.length) return "<p class=m>This sheet is empty.</p>";
  return `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("error" in v) return String(v.error);
    return "";
  }
  return String(v);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row.slice(0, MAX_COLS)); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row.slice(0, MAX_COLS)); }
  return rows;
}

async function body(fileName: string, data: Buffer, imageSrc: string): Promise<string> {
  const e = ext(fileName);
  if (e === "docx") {
    const mammoth = await import("mammoth");
    // Images come back as data: URLs, which the CSP allows; everything else is plain markup.
    const r = await mammoth.convertToHtml({ buffer: data });
    return `<article class=doc>${r.value || "<p class=m>This document has no text.</p>"}</article>`;
  }
  if (e === "xlsx") {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(data as unknown as ArrayBuffer);
    const parts: string[] = [];
    wb.eachSheet((ws) => {
      if (ws.state && ws.state !== "visible") return;
      const rows: string[][] = [];
      const cols = Math.min(ws.columnCount, MAX_COLS);
      ws.eachRow({ includeEmpty: true }, (r, n) => {
        if (n > MAX_ROWS) return;
        const out: string[] = [];
        for (let c = 1; c <= cols; c++) out.push(cellText(r.getCell(c).value));
        rows.push(out);
      });
      while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
      parts.push(`<h2>${esc(ws.name)}</h2>${table(rows)}${ws.rowCount > MAX_ROWS ? `<p class=m>First ${MAX_ROWS} rows shown. Download the file for the rest.</p>` : ""}`);
    });
    return parts.join("") || "<p class=m>This workbook has no visible sheets.</p>";
  }
  if (e === "csv") return table(parseCsv(data.toString("utf8")));
  if (e === "txt") return `<pre>${esc(data.toString("utf8").slice(0, 2_000_000))}</pre>`;
  return `<div class=img><img src="${esc(imageSrc)}" alt="${esc(fileName)}"></div>`;
}

const CSS = `
body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#172b4d;background:#fff;margin:0;padding:20px}
.doc{max-width:820px;margin:0 auto}.doc img{max-width:100%}
table{border-collapse:collapse;font-size:12px;margin:0 0 16px}th,td{border:1px solid #c1c7d0;padding:3px 6px;vertical-align:top;white-space:pre-wrap}
th{background:#f4f5f7;text-align:left}h2{font-size:14px;margin:16px 0 6px}.doc h1,.doc h2{margin:1em 0 .4em}
pre{white-space:pre-wrap;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;margin:0}.m{color:#6b778c}
.img{text-align:center}.img img{max-width:100%;max-height:calc(100vh - 40px)}
@media print{body{padding:0}.img img{max-height:none}th{background:#eee}}
`;

/** A complete, script-free HTML page previewing the file. */
export async function previewHtml(fileName: string, data: Buffer, imageSrc: string): Promise<string> {
  let inner: string;
  try {
    inner = await body(fileName, data, imageSrc);
  } catch {
    inner = `<p class=m>This file could not be read for a preview. Download it to open it in its own app.</p>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileName)}</title><style>${CSS}</style></head><body>${inner}</body></html>`;
}

export const PREVIEW_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
  // No scripts at all. No sandbox, so the page that embeds it (same origin) can call print() on the frame.
  "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
};
