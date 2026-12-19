// Pure part of the change preview for template / whole-programme re-uploads: what each row of the file would change
// in Pulse, field by field. No database here, so it is unit-tested (tests/programExport.test.ts).
import type { Role } from "@prisma/client";
import { ALL_ROLES, ROLE_LABEL } from "@/lib/permissions";
import type { ParsedProgram } from "./eepWorkbook";

export type FieldChange = { field: string; from: string; to: string };
export type RowChange = { what: "Task" | "Section" | "Stream" | "Module" | "Milestone" | "Team"; ref: string; title: string; action: "NEW" | "CHANGED"; changes: FieldChange[] };
export type Counts = { new: number; changed: number; same: number };
export type ChangePreview = {
  counts: Record<"tasks" | "streams" | "modules" | "milestones" | "team", Counts>;
  /** Tasks in Pulse that the file doesn't have: left as they are. */
  notInFile: number;
  rows: RowChange[];
  /** Rows with changes past the shown list. */
  more: number;
};
export const MAX_PREVIEW_ROWS = 400;

/** A task as Pulse has it, in the same shape as the file. */
export type TaskNow = {
  id: string; ref: string | null; kind: string; title: string; detail: string | null; owner: string | null; moduleCode: string; milestone: string | null;
  parentId: string | null; plannedStart: string | null; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null;
  pct: number; status: string; gaps: string[]; custom: Record<string, string>; // custom by label
};

const STATUS_TEXT: Record<string, string> = { NOT_STARTED: "Not Started", IN_PROGRESS: "In Progress", ON_HOLD: "On Hold", COMPLETE: "Complete" };
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "(blank)" : String(v));
const norm = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Role from the Team sheet's text: the label ("Program Manager"), the code (PROGRAM_MGR) or a short form (CPM). */
export function roleFromText(text: string): Role | null {
  const t = text.trim().toLowerCase();
  for (const r of ALL_ROLES) if (ROLE_LABEL[r].toLowerCase() === t || r.toLowerCase() === t || r.toLowerCase().replace(/_/g, " ") === t) return r;
  return ({ "customer pm": "CUST_PM", cpm: "CUST_PM", "module lead": "MODULE_LEAD" } as Record<string, Role>)[t] ?? null;
}

export function emptyPreview(): ChangePreview {
  const c = () => ({ new: 0, changed: 0, same: 0 });
  return { counts: { tasks: c(), streams: c(), modules: c(), milestones: c(), team: c() }, notInFile: 0, rows: [], more: 0 };
}

export function addRow(pv: ChangePreview, row: RowChange) {
  if (pv.rows.length < MAX_PREVIEW_ROWS) pv.rows.push(row);
  else pv.more++;
}

/** Compares one record's fields: [label, now, in file] triples, where only differing pairs count. */
export function fieldChanges(pairs: [string, unknown, unknown][]): FieldChange[] {
  return pairs.filter(([, a, b]) => norm(a == null ? null : String(a)) !== norm(b == null ? null : String(b))).map(([field, a, b]) => ({ field, from: show(a), to: show(b) }));
}

/**
 * Diff of the file's task rows against Pulse. `idOf` gives the database id a row would write to; `parentOf` the id of its
 * parent after import; `labelOf` the custom-field label of a file slot. Only fields the file carries are compared.
 */
export function diffTasks(
  pv: ChangePreview, tasks: ParsedProgram["tasks"], now: Map<string, TaskNow>,
  idOf: (t: ParsedProgram["tasks"][number]) => string, parentOf: (t: ParsedProgram["tasks"][number]) => string | null,
  labelOf: (slot: string) => string | undefined, refOf: (id: string | null) => string,
) {
  for (const t of tasks) {
    const id = idOf(t);
    const was = now.get(id);
    const what = t.kind === "SECTION" ? "Section" : "Task";
    if (!was) {
      pv.counts.tasks.new++;
      addRow(pv, { what, ref: "new", title: t.title, action: "NEW", changes: [{ field: "Module", from: "", to: t.moduleCode }, ...(t.parentKey || t.parentId ? [{ field: "Under", from: "", to: refOf(parentOf(t)) }] : [])] });
      continue;
    }
    const pairs: [string, unknown, unknown][] = [
      ["Task", was.title, t.title], ["Module", was.moduleCode, t.moduleCode], ["Under", refOf(was.parentId), refOf(parentOf(t))],
    ];
    if (was.kind !== "SECTION") pairs.push(
      ["Detail", was.detail, t.detail], ["Owner", was.owner, t.ownerName], ["Milestone", was.milestone, t.milestoneCode],
      ["Planned Start", was.plannedStart, t.plannedStart], ["Planned End", was.plannedEnd, t.plannedEnd],
      ["Actual Start", was.actualStart, t.actualStart], ["Actual End", was.actualEnd, t.actualEnd],
      ["% Complete", `${Math.round(was.pct * 100)}%`, `${Math.round(t.pct * 100)}%`], ["Status", STATUS_TEXT[was.status] ?? was.status, STATUS_TEXT[t.status] ?? t.status],
      ["Gap IDs", [...was.gaps].sort().join(", "), [...new Set(t.gapCodes)].sort().join(", ")],
    );
    for (const [slot, val] of Object.entries(t.custom)) {
      const label = labelOf(slot);
      if (label) pairs.push([label, was.custom[label.toLowerCase()] ?? null, val]);
    }
    const changes = fieldChanges(pairs);
    if (!changes.length) { pv.counts.tasks.same++; continue; }
    pv.counts.tasks.changed++;
    addRow(pv, { what: was.kind === "SECTION" ? "Section" : "Task", ref: was.ref ?? "", title: was.title, action: "CHANGED", changes });
  }
}
