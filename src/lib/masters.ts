// Masters (Admin > Masters): every editable dropdown list in Pulse, in one registry.
// Pure (no DB): the server side is src/server/masters/. Records store the label as text, so a rename is copied to every record
// that uses the old label (usedIn). Values that drive logic are "locked": they can be reordered but not renamed or removed.

export type MasterUse = { model: string; field: string; where?: Record<string, unknown>; label: string };
export type MasterList = {
  key: string; label: string; group: MasterGroup; help: string;
  /** Built-in values, used until an Admin saves the list for the first time. */
  defaults: string[];
  /** Values the code depends on: shown with a lock, never renamed or removed. */
  locked?: string[];
  usedIn: MasterUse[];
  /** Max label length (the column size). */
  max?: number;
  /** Uppercase codes such as currencies. */
  upper?: boolean;
};
export type MasterGroup = "Organisation" | "People" | "Delivery";

export const MASTER_LISTS: MasterList[] = [
  { key: "industry", label: "Industries", group: "Organisation", help: "Industry of a portfolio.",
    defaults: ["Energy and Utilities", "FMCG", "Manufacturing", "Public Sector", "Banking and Finance", "Retail", "Healthcare", "Telecom"],
    usedIn: [{ model: "portfolio", field: "industry", label: "Portfolios" }] },
  { key: "currency", label: "Currencies", group: "Organisation", help: "Three-letter currency codes offered for programs and rate cards.", upper: true, max: 3,
    defaults: ["USD", "INR", "EUR", "GBP", "AED", "ETB", "KES"], locked: ["USD"],
    usedIn: [{ model: "program", field: "currency", label: "Programs" }, { model: "rateCard", field: "currency", label: "Rate Cards" }] },
  { key: "location", label: "Locations", group: "People", help: "Work locations of resources, candidates and job descriptions.",
    defaults: ["Office", "Client Site", "Remote"],
    usedIn: [{ model: "resource", field: "location", label: "Resources" }, { model: "candidate", field: "location", label: "Candidates" }, { model: "jobDescription", field: "location", label: "Job Descriptions" }] },
  { key: "resourceType", label: "Resource Types", group: "People", help: "Employment type of a resource.",
    defaults: ["Regular", "Contractor", "Intern", "Shared"], locked: ["Contractor"],
    usedIn: [{ model: "resource", field: "resourceType", label: "Resources" }] },
  { key: "contractorCompany", label: "Contractor Companies", group: "People", help: "Companies that supply contractors. Picked on a resource whose Type is Contractor.",
    defaults: ["Dyotis", "Saltoris"],
    usedIn: [{ model: "resource", field: "contractorCompany", label: "Resources" }] },
  { key: "projectRole", label: "Project Roles", group: "People", help: "The role a person plays on a program, set per allocation. Separate from Designation (their HR title) and from the access role (what they can do in Pulse).",
    defaults: ["Program Manager", "Project Manager", "Delivery Manager", "Solution Architect", "Solution Consultant", "Senior Consultant", "Functional Consultant", "Technical Consultant", "Module Lead", "Engineer", "Developer", "Tester", "Business Analyst", "PMO"],
    usedIn: [{ model: "allocation", field: "projectRole", label: "Allocations" }] },
  { key: "designation", label: "Designations", group: "People", help: "Job titles used on resources, resource requests, candidates and job descriptions.",
    defaults: ["Program Manager", "Delivery Manager", "Solution Architect", "Functional Consultant", "Technical Consultant", "ABAP Developer", "Basis Consultant", "Business Analyst", "Tester"],
    usedIn: [{ model: "resource", field: "designation", label: "Resources" }, { model: "resourceRequest", field: "designation", label: "Resource Requests" }, { model: "candidate", field: "designation", label: "Candidates" }, { model: "jobDescription", field: "designation", label: "Job Descriptions" }] },
  { key: "tsCategory", label: "Timesheet Categories", group: "People", help: "Lines that are not a task on a timesheet. Internal (Non-Billable) is never billed.",
    defaults: ["Meeting or Workshop", "Training", "Travel to Site", "Internal (Non-Billable)"], locked: ["Internal (Non-Billable)"],
    usedIn: [{ model: "timesheetLine", field: "category", label: "Timesheet Lines" }] },
  { key: "hrSource", label: "Candidate Sources", group: "People", help: "Where a candidate came from.",
    defaults: ["Naukri", "LinkedIn", "Referral", "Agency", "Careers Page", "Internal"],
    usedIn: [{ model: "candidate", field: "source", label: "Candidates" }] },
  { key: "buildStatus", label: "Deliverable Build Statuses", group: "Delivery", help: "Build status of a deliverable. Delivered counts as done.",
    defaults: ["Not Started", "In Progress", "Ready for Review", "Delivered"], locked: ["Not Started", "Delivered"],
    usedIn: [{ model: "deliverable", field: "buildStatus", label: "Deliverables" }] },
  { key: "meetingProgram", label: "Meeting Categories (Program)", group: "Delivery", help: "Categories for meetings inside a program.",
    defaults: ["Scrum", "Review", "Customer", "Steering", "Workshop", "Internal"], max: 40,
    usedIn: [{ model: "meeting", field: "category", where: { programId: { not: null } }, label: "Program Meetings" }] },
  { key: "meetingGeneral", label: "Meeting Categories (General)", group: "Delivery", help: "Categories for company meetings outside any program.",
    defaults: ["Town Hall", "All Hands", "Leadership", "Training", "Celebration", "Other"], max: 40,
    usedIn: [{ model: "meeting", field: "category", where: { programId: null }, label: "General Meetings" }] },
];

export type MasterKey = (typeof MASTER_LISTS)[number]["key"];
export const masterList = (key: string) => MASTER_LISTS.find((l) => l.key === key);

/** Trims, squeezes spaces, caps the length; uppercases code lists. */
export function cleanLabel(list: MasterList, s: string): string {
  const v = s.replace(/\s+/g, " ").trim().slice(0, list.max ?? 120);
  return list.upper ? v.toUpperCase() : v;
}

/** Text pasted from Excel or typed one per line: first column of each line. Blank lines and duplicates (any case) are dropped. */
export function parsePaste(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const v = line.split("\t")[0].replace(/\s+/g, " ").trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

/** Until a list is saved: built-in values first, then values already found on records, so nothing in use goes missing. */
export function initialValues(list: MasterList, inUse: string[]): string[] {
  const out = [...list.defaults];
  const have = new Set(out.map((x) => x.toLowerCase()));
  for (const v of [...inUse].sort((a, b) => a.localeCompare(b))) {
    const c = cleanLabel(list, v);
    if (c && !have.has(c.toLowerCase())) { have.add(c.toLowerCase()); out.push(c); }
  }
  return out;
}

export type GridRow = { id: string; label: string; active: boolean; orig?: string };
export type ListProblem = { row: number; message: string };

/** Checks a list before saving: no blanks, no duplicates (any case), locked values kept and unrenamed. */
export function listProblems(list: MasterList, rows: GridRow[]): ListProblem[] {
  const errs: ListProblem[] = [];
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    const v = cleanLabel(list, r.label);
    if (!v) { errs.push({ row: i, message: "Value is empty." }); return; }
    if (list.upper && list.max === 3 && !/^[A-Z]{3}$/.test(v)) errs.push({ row: i, message: "Use a 3-letter code, e.g. USD." });
    const k = v.toLowerCase();
    if (seen.has(k)) errs.push({ row: i, message: `Same as row ${seen.get(k)! + 1}.` });
    else seen.set(k, i);
    if (r.orig && list.locked?.includes(r.orig) && r.orig !== v) errs.push({ row: i, message: `${r.orig} is used by Pulse itself and can't be renamed.` });
  });
  for (const l of list.locked ?? []) {
    if (!rows.some((r) => (r.orig ?? cleanLabel(list, r.label)) === l)) errs.push({ row: -1, message: `${l} is used by Pulse itself and can't be removed.` });
  }
  return errs;
}

/** Options for a dropdown: the list's active values, plus the record's current value if it was retired, so editing never blanks it. */
export function withCurrent(options: string[], current: string | null | undefined): string[] {
  return current && !options.includes(current) ? [...options, current] : options;
}

/** Fixed lists shown read-only on the Masters screen: they drive workflows, so they change only with a release. */
export const SYSTEM_LISTS: { label: string; values: string[]; where: string }[] = [
  { label: "Task Statuses", values: ["Not Started", "In Progress", "On Hold", "Complete"], where: "Plan, Grid, Tasks" },
  { label: "Task Sides", values: ["Internal", "Customer", "Contractor"], where: "Tasks, Dependencies" },
  { label: "Program Types", values: ["Project", "AMS"], where: "Programs" },
  { label: "Ticket Priorities", values: ["P1", "P2", "P3", "P4"], where: "Tickets (SLA)" },
  { label: "Ticket Channels", values: ["Portal", "In App", "Email", "Phone"], where: "Tickets" },
  { label: "Cost Categories", values: ["Labour", "Contractor", "Travel", "Overhead", "Other"], where: "P&L" },
  { label: "Risk Severities", values: ["High", "Medium", "Low"], where: "Risks, Gaps" },
  { label: "Staffing Statuses", values: ["Active", "Bench", "Notice", "Resigned", "Long Leave", "Exited"], where: "Resources" },
];

// ---------------------------------------------------------------- who can do what
// Claude's defaults (not yet confirmed by Manas): Admin edits every list; a Portfolio Manager edits Portfolios and Customers
// and sees the rest; CEO and CFO see Masters read-only.
type R = string;
export const canViewMasters = (r: R) => ["ADMIN", "PORTFOLIO_MGR", "CEO", "CFO"].includes(r);
export const canEditLists = (r: R) => r === "ADMIN";
export const canEditOrgMasters = (r: R) => r === "ADMIN" || r === "PORTFOLIO_MGR";

/** Portfolio and customer ids look like PF-FMCG and CU-ZENITH (the seed's style). */
export function newMasterId(prefix: string, name: string, taken: Set<string>): string {
  const base = prefix + "-" + (name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "NEW");
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}
