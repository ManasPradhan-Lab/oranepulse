// CSV import helpers for billing plans and cost lines (Excel: File > Save As > CSV UTF-8).
import { parseDateInput } from "../dates";

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. Also accepts semicolons when no comma is present. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const first = s.split(/\r?\n/)[0] ?? "";
  const sep = !first.includes(",") && first.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export const csvLine = (cells: (string | number | null | undefined)[]) =>
  cells.map((c) => { const v = c == null ? "" : String(c); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(",");

/** Rows as objects keyed by normalised header ("Invoice No" -> "invoiceno"). */
export function records(rows: string[][]) {
  const [h, ...rest] = rows;
  if (!h) return [];
  const keys = h.map((x) => x.trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
  return rest.map((r, i) => ({ line: i + 2, get: (k: string) => (r[keys.indexOf(k)] ?? "").trim() }));
}

/** Money: "1,25,000", "$1,250,000.50", "1.2M", "850K", "2L", "1.5Cr". */
export function parseAmount(s: string): number | null {
  const t = s.replace(/[\s,$€£₹]|USD|INR|EUR|GBP/gi, "");
  const m = t.match(/^(-?\d+(?:\.\d+)?)(k|m|l|cr)?$/i);
  if (!m) return null;
  const unit = (m[2] ?? "").toLowerCase();
  return +m[1] * ({ m: 1e6, k: 1e3, l: 1e5, cr: 1e7 }[unit] ?? 1);
}

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Month: "2026-12", "Dec 2026", "Dec-26", "12/2026" or any date (its month). Returns the first day (UTC). */
export function parseMonth(s: string, ref = new Date()): Date | null {
  const t = s.trim().toLowerCase();
  let m = t.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return +m[2] >= 1 && +m[2] <= 12 ? new Date(Date.UTC(+m[1], +m[2] - 1, 1)) : null;
  m = t.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) return +m[1] >= 1 && +m[1] <= 12 ? new Date(Date.UTC(+m[2], +m[1] - 1, 1)) : null;
  m = t.match(/^([a-z]{3})[a-z]*[\s\-']+(\d{2}|\d{4})$/);
  if (m && MON.includes(m[1])) { const y = +m[2] < 100 ? +m[2] + 2000 : +m[2]; return new Date(Date.UTC(y, MON.indexOf(m[1]), 1)); }
  const d = parseDateInput(s, ref);
  return d ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)) : null;
}

export const BILLING_HEADERS = ["Label", "Due", "Amount", "Status", "Milestone", "Invoice No", "Invoiced On", "Paid On"];
export const COST_HEADERS = ["Month", "Category", "Label", "Amount"];
export const COST_CATEGORIES = ["LABOUR", "CONTRACTOR", "TRAVEL", "OVERHEAD", "OTHER"];
