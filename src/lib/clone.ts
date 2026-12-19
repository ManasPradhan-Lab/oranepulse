// Program clone (Manas, 19 Dec: "From the program screen, admin can clone a program").
// Pure helpers, shared by the server action and tests. Ids keep the source's suffix under the new program id
// (PG-EEP.MOD-MM -> PG-EEP2.MOD-MM, PG-EEP.T-0412 -> PG-EEP2.T-0412), so re-importing the same workbook into the
// clone updates the cloned rows instead of adding new ones. Task refs keep their sequence number under the new
// project number (2001-TSK-0042 -> 2003-TSK-0042).

export type DateMode = "shift" | "keep" | "clear";

export type CloneOptions = {
  tasks: boolean; // copy the plan (tasks, sections, dependencies, links)
  dates: DateMode; // planned dates and milestone due dates
  resetProgress: boolean; // status Not Started, 0%, no actual dates
  team: boolean; // memberships and module leads
  assignees: boolean; // task owners and assignees (needs team)
};

export const CLONE_DEFAULTS: CloneOptions = { tasks: true, dates: "shift", resetProgress: true, team: true, assignees: true };

/** Reads the clone form's options; unchecked boxes are absent from a form post. */
export function parseCloneOptions(get: (k: string) => string | null): CloneOptions {
  const on = (k: string) => get(k) === "on";
  const d = get("dates");
  const dates: DateMode = d === "keep" || d === "clear" ? d : "shift";
  const team = on("team");
  return { tasks: on("tasks"), dates, resetProgress: on("resetProgress"), team, assignees: team && on("assignees") };
}

/** Moves an id from the source program to the clone: the source prefix is swapped, anything else is prefixed. */
export function cloneId(oldProgramId: string, newProgramId: string, id: string) {
  return id.startsWith(`${oldProgramId}.`) ? `${newProgramId}${id.slice(oldProgramId.length)}` : `${newProgramId}.${id}`;
}

/** 2001-TSK-0042 -> 2003-TSK-0042; 2001-MS-SAP-M1 -> 2003-MS-SAP-M1. Refs from another numbering stay null. */
export function cloneRef(oldNo: number, newNo: number, ref: string | null) {
  if (!ref) return null;
  return ref.startsWith(`${oldNo}-`) ? `${newNo}${ref.slice(String(oldNo).length)}` : null;
}

const DAY = 86_400_000;

/** Whole days to move dates by: new start minus the source start (or its earliest planned date). 0 when either is unknown. */
export function shiftDays(sourceStart: Date | null, newStart: Date | null) {
  if (!sourceStart || !newStart) return 0;
  return Math.round((newStart.getTime() - sourceStart.getTime()) / DAY);
}

export function moveDate(d: Date | null, mode: DateMode, days: number): Date | null {
  if (!d || mode === "clear") return null;
  return mode === "shift" && days ? new Date(d.getTime() + days * DAY) : d;
}

/** Orders tasks so a parent is always created before its children (the parent foreign key holds in a batch insert). */
export function parentsFirst<T extends { id: string; parentId: string | null }>(tasks: T[]): T[][] {
  const ids = new Set(tasks.map((t) => t.id));
  const level = new Map<string, number>();
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depth = (t: T, seen = new Set<string>()): number => {
    if (level.has(t.id)) return level.get(t.id)!;
    let v = 0;
    if (t.parentId && ids.has(t.parentId) && !seen.has(t.id)) {
      seen.add(t.id);
      v = 1 + depth(byId.get(t.parentId)!, seen);
    }
    level.set(t.id, v);
    return v;
  };
  const out: T[][] = [];
  for (const t of tasks) (out[depth(t)] ??= []).push(t);
  return out.filter(Boolean);
}

/** Saved grid views point at stream and module ids; moves those to the clone. */
export function cloneViewConfig(oldProgramId: string, newProgramId: string, config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return config;
  const c = { ...(config as Record<string, unknown>) };
  for (const k of ["streamId", "moduleId"]) if (typeof c[k] === "string" && c[k]) c[k] = cloneId(oldProgramId, newProgramId, c[k] as string);
  return c;
}
