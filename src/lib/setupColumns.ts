// One column list for the program setup grids (Setup › Streams, Modules, Milestones), the master template's sheets of
// the same names, and the whole-programme export, so a file filled in Excel always fits the grid (Manas 19 Dec:
// "if I am uploading a template, then the template has to be in that way only"). Client-safe: no server imports.

export type SetupKind = "streams" | "modules" | "milestones";
export type SetupCol = { key: string; label: string; required?: boolean; note: string; kind?: "number" | "date"; width?: number; aliases?: string[] };

export const SETUP_SHEET: Record<SetupKind, string> = { streams: "Streams", modules: "Modules", milestones: "Milestones" };

export const SETUP_COLUMNS: Record<SetupKind, SetupCol[]> = {
  streams: [
    { key: "name", label: "Stream", required: true, note: "Workstream name, e.g. SAP Stabilisation, Digital Apps.", width: 260, aliases: ["workstream", "stream name"] },
    { key: "weight", label: "Weight %", kind: "number", note: "Optional. Share of the program, e.g. 40, used for program progress. Blank = split equally.", width: 110, aliases: ["weight", "weightage", "weightage %", "weight % (optional)"] },
    { key: "description", label: "Description", note: "Optional. What the stream covers.", width: 260, aliases: ["stream description", "notes"] },
  ],
  modules: [
    { key: "stream", label: "Stream", required: true, note: "Stream the module belongs to (as on the Streams sheet).", width: 200, aliases: ["workstream"] },
    { key: "name", label: "Module Name", required: true, note: "Full name, e.g. Materials Management.", width: 230, aliases: ["module / app", "module", "module/app", "app", "name"] },
    { key: "code", label: "Module Code", required: true, note: "Short code, e.g. MM, EWM, PS. Blank = taken from a name like \"Project System (PS)\".", width: 100, aliases: ["code"] },
    { key: "parent", label: "Parent Module Code", note: "Optional. For a sub-module: the code of the module it sits under (same stream).", width: 110, aliases: ["parent module", "parent"] },
    { key: "lead", label: "Module Lead", note: "Optional. Name or email of the lead (a Pulse user). \"A / B\" takes the first.", width: 180, aliases: ["module lead email", "lead", "lead email"] },
    { key: "weight", label: "Weight %", kind: "number", note: "Optional. Share of its stream, e.g. 164 scope items or 25%. Blank = split equally.", width: 90, aliases: ["weight", "weight (scope items)"] },
  ],
  milestones: [
    { key: "code", label: "Milestone Code", required: true, note: "M1, M2 ... (tasks use this code in their Milestone column).", width: 90, aliases: ["code"] },
    { key: "name", label: "Milestone Name", required: true, note: "e.g. Gap Analysis, Design and MVP.", width: 250, aliases: ["milestone", "name"] },
    { key: "stream", label: "Stream", note: "Optional. Blank = the whole program.", width: 180, aliases: ["workstream"] },
    { key: "module", label: "Module Code", note: "Optional. A milestone of one module (its stream is filled in).", width: 100, aliases: ["module"] },
    { key: "start", label: "Planned Start", kind: "date", note: "Date, e.g. 04-May-26 or 0405.", width: 110, aliases: ["start", "start date"] },
    { key: "end", label: "Planned End", kind: "date", note: "Date the milestone is due.", width: 110, aliases: ["due date", "due", "end", "end date"] },
    { key: "value", label: "Value", kind: "number", note: "Optional. Contract value of the milestone in the program's currency (milestone-wise payment).", width: 120, aliases: ["amount", "value (inr)", "value (usd)"] },
    { key: "weight", label: "Weight %", kind: "number", note: "Optional. Share of the program's progress. Blank = split equally.", width: 90, aliases: ["weight"] },
  ],
};

const norm = (h: string) => h.replace(/\s*\*\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Maps a header row to column keys (by label or alias); null when the row isn't a header. "Pulse ID" maps to "id". */
export function headerMap(kind: SetupKind, row: string[]): (string | null)[] | null {
  const cols = SETUP_COLUMNS[kind];
  const keys = row.map((h) => {
    const n = norm(String(h ?? ""));
    if (n === "pulse id") return "id";
    return cols.find((c) => norm(c.label) === n || c.aliases?.includes(n))?.key ?? null;
  });
  return keys.filter(Boolean).length >= Math.min(2, cols.length) ? keys : null;
}

export type SetupRow = Record<string, string> & { id?: string };

/** Rows of a pasted block or sheet: by header when the first row is one, else by position from column `start`. */
export function rowsFromMatrix(kind: SetupKind, m: string[][], start = 0): SetupRow[] {
  const cols = SETUP_COLUMNS[kind];
  const hm = m.length ? headerMap(kind, m[0]) : null;
  const body = hm ? m.slice(1) : m;
  return body.filter((r) => r.some((c) => String(c ?? "").trim())).map((r) => {
    const o: SetupRow = {};
    r.forEach((c, i) => {
      const k = hm ? hm[i] : cols[start + i]?.key;
      if (k) o[k] = String(c ?? "").trim();
    });
    return tidy(kind, o);
  });
}

/** Excel paste text (tab separated, quoted cells may hold tabs or new lines) to a matrix. */
export function parseTsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const t = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === "\t") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}

/** Fills what can be derived: module code from "Project System (PS)", percentages pasted as 0.4 or "40%". */
export function tidy(kind: SetupKind, o: SetupRow): SetupRow {
  if (kind === "modules" && !o.code && o.name) {
    const m = o.name.match(/\(([A-Za-z0-9][A-Za-z0-9 /-]{0,15})\)\s*$/);
    if (m) o.code = m[1].replace(/[^A-Za-z0-9-]+/g, "").toUpperCase().slice(0, 12);
  }
  if (o.weight) o.weight = o.weight.replace(/%$/, "").trim();
  return o;
}
