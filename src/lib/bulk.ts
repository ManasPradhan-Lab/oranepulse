// Resources › bulk update (Manas, 19 Dec): pick people with checkboxes, set one or more fields, preview, then apply.
// Pure planning (no database) so it can be tested: the server loads people and rights, this decides what changes.
import { allocationError, CONTRACTOR_TYPE, STAFF_STATUS } from "./people";

export type BulkAlloc = { programId: string; moduleId?: string | null; pct?: number; projectRole?: string | null };
export type BulkSet = {
  designation?: string | null; resourceType?: string | null; contractorCompany?: string | null; location?: string | null;
  managerId?: string | null; status?: string; attendanceApplicable?: boolean; alloc?: BulkAlloc;
  /** Resigned / Exited: who takes over their open work (resource id; Responsibility Handover). */
  replacementId?: string | null;
};
export type BulkPerson = {
  id: string; name: string; designation: string | null; resourceType: string | null; contractorCompany: string | null; location: string | null;
  managerId: string | null; status: string; attendanceApplicable: boolean;
  /** General Management, organization level: no program allocation */ orgOverhead?: boolean;
  /** General Management, project level: allocations carry no module */ projectOverhead?: boolean;
  allocations: { programId: string; pct: number; moduleId: string | null; projectRole: string | null }[];
  /** may edit master data (canEditResource) */ canEdit: boolean;
};
export type BulkRights = { manager: boolean; status: boolean; allocPrograms: string[] };
export type BulkLabels = { users: Record<string, string>; programs: Record<string, string>; modules: Record<string, string> };
export type BulkChange = { field: string; from: string; to: string };
export type BulkPlan = {
  id: string; name: string; changes: BulkChange[]; error?: string;
  data: Partial<Pick<BulkPerson, "designation" | "resourceType" | "contractorCompany" | "location" | "managerId" | "status" | "attendanceApplicable">>;
  alloc?: { programId: string; pct: number; moduleId: string | null; projectRole: string | null; isNew: boolean };
};

const show = (v: unknown) => (v == null || v === "" ? "blank" : String(v));
const MASTER = ["designation", "resourceType", "contractorCompany", "location", "attendanceApplicable"] as const;
const LABEL: Record<string, string> = {
  designation: "Designation", resourceType: "Type", contractorCompany: "Contractor Company", location: "Location",
  managerId: "People Manager", status: "Status", attendanceApplicable: "Attendance Applicable",
};

/** What a bulk update does to each person. A person with any refused part is left out entirely (error set). */
export function planBulk(people: BulkPerson[], set: BulkSet, rights: BulkRights, labels: BulkLabels): BulkPlan[] {
  return people.map((p) => {
    const out: BulkPlan = { id: p.id, name: p.name, changes: [], data: {} };
    const fail = (e: string) => ({ ...out, changes: [], data: {}, alloc: undefined, error: e });
    const masterAsked = MASTER.some((k) => set[k] !== undefined);
    if (masterAsked && !p.canEdit) return fail("You can't edit this person's details.");
    if (set.managerId !== undefined && !rights.manager) return fail("Only Admin, HR, Portfolio or Program Manager set People Managers.");
    if (set.status !== undefined && (!rights.status || !(set.status in STAFF_STATUS))) return fail("You can't change staffing status.");

    const type = set.resourceType !== undefined ? set.resourceType : p.resourceType;
    let company = set.contractorCompany !== undefined ? set.contractorCompany : p.contractorCompany;
    if (type !== CONTRACTOR_TYPE) company = null;
    else if (!company) return fail("Contractor needs a Contractor Company: pick one too.");
    const next = {
      designation: set.designation !== undefined ? set.designation : p.designation, resourceType: type, contractorCompany: company,
      location: set.location !== undefined ? set.location : p.location, managerId: set.managerId !== undefined ? set.managerId : p.managerId,
      status: set.status ?? p.status, attendanceApplicable: set.attendanceApplicable ?? p.attendanceApplicable,
    };
    for (const k of Object.keys(next) as (keyof typeof next)[]) {
      if (next[k] === p[k]) continue;
      (out.data as Record<string, unknown>)[k] = next[k];
      const f = (v: unknown) => (k === "managerId" ? (v ? labels.users[v as string] ?? "someone" : "none") : k === "status" ? STAFF_STATUS[v as keyof typeof STAFF_STATUS]?.label ?? show(v) : k === "attendanceApplicable" ? (v ? "Yes" : "No") : show(v));
      out.changes.push({ field: LABEL[k], from: f(p[k]), to: f(next[k]) });
    }

    if (set.alloc) {
      const a = set.alloc;
      if (!rights.allocPrograms.includes(a.programId)) return fail("You can allocate only in your programs.");
      const cur = p.allocations.find((x) => x.programId === a.programId);
      const pct = a.pct ?? cur?.pct;
      if (pct == null) return fail(`Not in ${labels.programs[a.programId] ?? "that program"} yet: give an Allocation %.`);
      const err = allocationError(p.allocations, a.programId, pct, p.orgOverhead);
      if (err) return fail(err);
      const moduleId = p.projectOverhead ? null : a.moduleId !== undefined ? a.moduleId : cur?.moduleId ?? null;
      const projectRole = a.projectRole !== undefined ? a.projectRole : cur?.projectRole ?? null;
      const prog = labels.programs[a.programId] ?? a.programId;
      if (!cur || cur.pct !== pct) out.changes.push({ field: `${prog} Allocation`, from: cur ? `${cur.pct}%` : "not allocated", to: `${pct}%` });
      if ((cur?.moduleId ?? null) !== moduleId) out.changes.push({ field: `${prog} Module`, from: cur?.moduleId ? labels.modules[cur.moduleId] ?? "?" : "none", to: moduleId ? labels.modules[moduleId] ?? "?" : "none" });
      if ((cur?.projectRole ?? null) !== projectRole) out.changes.push({ field: `${prog} Project Role`, from: show(cur?.projectRole), to: show(projectRole) });
      if (!cur || cur.pct !== pct || (cur.moduleId ?? null) !== moduleId || (cur.projectRole ?? null) !== projectRole)
        out.alloc = { programId: a.programId, pct, moduleId, projectRole, isNew: !cur };
    }
    return out;
  });
}
