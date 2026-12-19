// Quick date entry (Manas, 18 Dec): typing a date must be easy. "DDMM" means that day in the current year,
// so nobody types the full date. Used by <DateInput> everywhere a date is entered, and by grid paste/import.
//
// Accepted (day first, never month first):
//   1812 · 18/12 · 18-12 · 18.12 · 18 12      -> 18 Dec of the reference year
//   181227 · 18/12/27                          -> 18 Dec 2027 (two-digit year = 20YY)
//   18122027 · 18/12/2027                      -> 18 Dec 2027
//   2027-12-18                                 -> ISO, as is
//   18 Dec · 18-Dec-27 · 18 December 2027      -> month names (also how dates are shown, so a shown date re-parses)
//   t / today, +3 / -2 (days from today)       -> relative
// Returns null when the text is not a real calendar date (e.g. 3102).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function make(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt : null;
}

/** Parses typed text into a UTC date (midnight). `ref` supplies "this year" and "today". */
export function parseDateInput(text: string, ref: Date = new Date()): Date | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const today = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
  if (s === "t" || s === "today") return new Date(today);
  const rel = s.match(/^([+-])(\d{1,3})$/);
  if (rel) return new Date(today + (rel[1] === "+" ? 1 : -1) * Number(rel[2]) * 864e5);

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return make(+iso[1], +iso[2], +iso[3]);

  const named = s.match(/^(\d{1,2})[\s\-.]?([a-z]{3,9})\.?(?:[\s\-,]+(\d{2}|\d{4}))?$/);
  if (named) {
    const mi = MONTHS.findIndex((x) => named[2].startsWith(x.toLowerCase()));
    if (mi < 0) return null;
    const yy = named[3] ? +named[3] : ref.getFullYear();
    return make(yy < 100 ? yy + 2000 : yy, mi + 1, +named[1]);
  }

  let d: number, m: number, y: number | undefined;
  const sep = s.match(/^(\d{1,2})[\/.\- ](\d{1,2})(?:[\/.\- ](\d{2}|\d{4}))?$/);
  const digits = s.match(/^\d+$/) ? s : null;
  if (sep) {
    d = +sep[1]; m = +sep[2]; y = sep[3] ? +sep[3] : undefined;
  } else if (digits && (digits.length === 4 || digits.length === 6 || digits.length === 8)) {
    d = +digits.slice(0, 2); m = +digits.slice(2, 4);
    y = digits.length > 4 ? +digits.slice(4) : undefined;
  } else return null;

  if (y === undefined) y = ref.getFullYear();
  else if (y < 100) y += 2000;
  return make(y, m, d);
}

/** "18 Dec 2026" (the display format for dates in tables and inputs). */
export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d) : d;
  if (isNaN(x.getTime())) return "";
  return `${String(x.getUTCDate()).padStart(2, "0")} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
}

/** "18-12-26": the compact form used in grids (Manas, 19 Dec: dates take less space). parseDateInput reads it back. */
export function shortDate(d: Date | string | null | undefined): string {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d.length === 10 ? d + "T00:00:00Z" : d) : d;
  if (isNaN(x.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(x.getUTCDate())}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCFullYear() % 100)}`;
}

/** "2026-12-18", for hidden form values and the database. */
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
