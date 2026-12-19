// People module (M4) rules: attendance codes and who may see or change them, leave, allocation, timesheet chain and
// performance scores. Pure functions (no DB) so every screen and action uses the same rules and tests can cover them.
// Sources: notes/pms-auth-and-permissions.md (Attendance, Performance, HR), design note (Timesheet, ResourceRequest),
// Manas 18 Dec: register like his screenshot (WFO / WFH / Leave), scoped by role, Program / Project / Module filters;
// a person's People Manager, Program Manager, Module Lead or HR may set their WFH or leave and change their attendance.
import type { Role } from "@prisma/client";

// ---------------------------------------------------------------- attendance codes
export const ATT = {
  WFO: { short: "WFO", label: "Work From Office", bg: "#22a06b", fg: "#fff" },
  WFH: { short: "WFH", label: "Work From Home", bg: "#0c66e4", fg: "#fff" },
  CS: { short: "CS", label: "Client Site", bg: "#1d7f8c", fg: "#fff" },
  L: { short: "L", label: "Leave", bg: "#6e5dc6", fg: "#fff" },
  HL: { short: "HL", label: "Half-Day Leave", bg: "#a54800", fg: "#fff" },
  A: { short: "A", label: "Absent", bg: "#c9372c", fg: "#fff" },
} as const;
export type AttCode = keyof typeof ATT;
export const ATT_CODES = Object.keys(ATT) as AttCode[];
/** Order a click moves through on the register. */
export const ATT_CYCLE: AttCode[] = ["WFO", "WFH", "CS", "L", "HL", "A"];
/** What a person may mark for themselves (leave goes through a request). */
export const SELF_CODES: AttCode[] = ["WFO", "WFH", "CS"];
export const isAttCode = (s: string): s is AttCode => (ATT_CODES as string[]).includes(s);
export const nextCode = (c: AttCode | null): AttCode => (c ? ATT_CYCLE[(ATT_CYCLE.indexOf(c) + 1) % ATT_CYCLE.length] : "WFO");

/**
 * What a register cell shows. Marked wins; then holiday (PH); weekend and future days stay blank;
 * a past working day nobody marked shows NM ("not marked", counted as absent, as in Manas's reference).
 */
export type CellCode = AttCode | "PH" | "NM" | "NO" | "";
/** `unmarkedAbsent` is the program setting: true (default) = NM, counted absent; false = NO, counted Work From Office. */
export function cellCode(o: { marked?: AttCode | null; holiday?: boolean; date: string; today: string; unmarkedAbsent?: boolean }): CellCode {
  if (o.marked) return o.marked;
  if (o.holiday) return "PH";
  if (isWeekend(o.date)) return "";
  if (o.date >= o.today) return "";
  return o.unmarkedAbsent === false ? "NO" : "NM";
}

// ---------------------------------------------------------------- per-program settings (Manas: "keep it a setting, project-wise")
export type PeopleSettings = { projectLevel: "STREAM" | "PROGRAM"; unmarkedAbsent: boolean; dmCanEdit: boolean };

/** A person in several programs: their main program (largest allocation) decides how their unmarked days count. */
export function mainProgram(allocs: { programId: string; pct?: number }[]) {
  return [...allocs].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0]?.programId ?? null;
}

/** Day counts for the totals columns. Half-day leave counts 0.5 present + 0.5 leave in `presentDays`. */
export function totals(cells: CellCode[]) {
  const t = { WFO: 0, WFH: 0, CS: 0, L: 0, HL: 0, A: 0, PH: 0, NM: 0, NO: 0 };
  for (const c of cells) if (c) t[c]++;
  t.WFO += t.NO;
  return { ...t, absent: t.A + t.NM, presentDays: t.WFO + t.WFH + t.CS + t.HL * 0.5, leaveDays: t.L + t.HL * 0.5 };
}

// ---------------------------------------------------------------- dates (ISO YYYY-MM-DD, UTC)
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const utcDate = (iso: string) => new Date(iso + "T00:00:00Z");
export const addDaysIso = (iso: string, n: number) => isoDay(new Date(utcDate(iso).getTime() + n * 864e5));
export const weekday = (iso: string) => utcDate(iso).getUTCDay(); // 0 Sun .. 6 Sat
export const isWeekend = (iso: string) => weekday(iso) === 0 || weekday(iso) === 6;
export function monthDays(y: number, m: number): string[] {
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${y}-${String(m).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`);
}
/** Monday of the week holding `iso`. */
export function weekStart(iso: string) {
  const wd = weekday(iso);
  return addDaysIso(iso, wd === 0 ? -6 : 1 - wd);
}
/** Working days between two dates inclusive, skipping weekends and holidays. */
export function workingDays(from: string, to: string, holidays: Set<string> = new Set()) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysIso(d, 1)) if (!isWeekend(d) && !holidays.has(d)) out.push(d);
  return out;
}

// ---------------------------------------------------------------- who sees and who changes a person's attendance
/** The signed-in user as the people rules need them. */
export type Viewer = {
  userId: string;
  orgRole: Role;
  memberships: { programId: string; role: Role }[];
  /** Modules this user leads (Module.leadId). */
  ledModuleIds: string[];
  /** The user's own Resource id, if they are on the resource list. */
  resourceId?: string | null;
  /** Programs whose setting lets a Delivery Manager change attendance (PeopleSetting.dmCanEdit). */
  dmEditPrograms?: string[];
};
/** A person on the register. */
export type Person = { id: string; managerId: string | null; allocations: { programId: string; moduleId: string | null }[] };

const SEE_ALL: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "HR_HEAD", "HR_EXEC"];
const HR: Role[] = ["ADMIN", "HR_HEAD", "HR_EXEC"];
const isCust = (r: Role) => r.startsWith("CUST_");

const progRoles = (v: Viewer, p: Person) => p.allocations.flatMap((a) => v.memberships.filter((m) => m.programId === a.programId).map((m) => m.role));
const leadsModuleOf = (v: Viewer, p: Person) => p.allocations.some((a) => a.moduleId && v.ledModuleIds.includes(a.moduleId));

/**
 * Register visibility: CEO, CFO, Admin, Portfolio Manager and HR see everyone; Program and Delivery Managers their
 * programs' people; Module Leads their module's people; a People Manager their reports; everyone themselves.
 * Customers never.
 */
export function canSeeAttendance(v: Viewer, p: Person): boolean {
  if (isCust(v.orgRole)) return false;
  if (SEE_ALL.includes(v.orgRole)) return true;
  if (v.resourceId === p.id || p.managerId === v.userId) return true;
  const roles = progRoles(v, p);
  if (roles.includes("PROGRAM_MGR") || roles.includes("DELIVERY_MGR") || roles.includes("PORTFOLIO_MGR")) return true;
  return leadsModuleOf(v, p);
}

/**
 * Set someone's WFH or leave and change their attendance (Manas, 18 Dec): their People Manager, the Program Manager
 * of a program they work in, the Module Lead of their module, or HR (Admin too). Every change is logged.
 */
export function canChangeAttendance(v: Viewer, p: Person): boolean {
  if (isCust(v.orgRole)) return false;
  if (HR.includes(v.orgRole)) return true;
  if (p.managerId === v.userId) return true;
  const roles = progRoles(v, p);
  if (roles.includes("PROGRAM_MGR")) return true;
  if (p.allocations.some((a) => v.dmEditPrograms?.includes(a.programId) && v.memberships.some((m) => m.programId === a.programId && m.role === "DELIVERY_MGR"))) return true;
  return roles.includes("MODULE_LEAD") && leadsModuleOf(v, p);
}

/** A person marks their own day (today only, WFO / WFH / Client Site). Leave goes through a request. */
export const canMarkSelf = (v: Viewer, p: Person, date: string, today: string, code: AttCode) =>
  v.resourceId === p.id && date === today && SELF_CODES.includes(code);

/** Decide a leave or WFH request: the same people who may change the person's attendance, never the person. */
export const canDecideLeave = (v: Viewer, p: Person) => v.resourceId !== p.id && canChangeAttendance(v, p);
/** Module Lead recommends (the Program Manager decides). */
export const canRecommendLeave = (v: Viewer, p: Person) => v.resourceId !== p.id && leadsModuleOf(v, p);

// ---------------------------------------------------------------- allocation
/** Over-allocation block: a person's allocations across programs may not exceed 100%. */
/** `orgOverhead`: the person is organization-level General Management, who takes no program allocation. */
export function allocationError(current: { programId: string; pct: number }[], programId: string, pct: number, orgOverhead = false): string | null {
  if (!(pct >= 0 && pct <= 100)) return "Allocation must be between 0 and 100%.";
  if (orgOverhead && pct > 0) return GM_NO_ALLOC;
  const others = current.filter((a) => a.programId !== programId).reduce((s, a) => s + a.pct, 0);
  return others + pct > 100 ? `Over-allocated: already ${others}% elsewhere, so at most ${100 - others}% is free.` : null;
}

// ---------------------------------------------------------------- General Management (Manas, 19 Dec)
// "If a resource has been considered for general management, then its salary goes to overhead and there is no timesheet.
// They are applicable for all programs across Pulse." So a General Management person takes no program allocation (their
// time belongs to every program), never fills a timesheet, is never on the bench, and their pay is company overhead,
// already covered by each program's Company Overhead setting rather than charged to one program.
// Manas (19 Dec, follow-up): two options. Organization-level overhead = the above. Project-level overhead = allocated to
// programs as usual, but with no module, no timesheet, and their salary x allocation is that program's overhead cost.
// Either option hides the module on their allocations.
export const GM_LABEL = "General Management";
export type GmLevel = "ORG" | "PROJECT";
export const GM_LEVEL: Record<GmLevel, { label: string; short: string; help: string }> = {
  ORG: { label: "Organization-Level Overhead", short: "Organization", help: "serves all programs; salary is company overhead; no program allocation, no timesheet" },
  PROJECT: { label: "Project-Level Overhead", short: "Project", help: "allocated to programs without a module; salary x allocation is that program's overhead; no timesheet" },
};
type GmRes = { generalManagement: boolean; gmLevel?: string | null };
export const gmLevelOf = (r: GmRes): GmLevel | null => (!r.generalManagement ? null : r.gmLevel === "PROJECT" ? "PROJECT" : "ORG");
export const isOrgOverhead = (r: GmRes) => gmLevelOf(r) === "ORG";
export const isProjectOverhead = (r: GmRes) => gmLevelOf(r) === "PROJECT";
export const GM_NO_ALLOC = "Organization-level overhead staff serve all programs, so they take no program allocation. Change them to Project-Level Overhead, or switch General Management off, on their Allocation tab first.";
/** Who may switch General Management on or off: it touches every program, so org-wide staffing roles only. */
export const canSetGeneralManagement = (orgRole: string) => ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(orgRole);
/** "General Management" column of a Resources sheet: Yes or Organization = organization level, Project = project level,
 *  No = off, blank = leave as it is. */
export function parseGm(v: unknown): GmLevel | "OFF" | undefined {
  const s = String(v ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (["yes", "y", "true", "1", "org", "organization", "organisation", "organization level", "organisation level", "organization level overhead", "organisation level overhead"].includes(s)) return "ORG";
  if (["project", "project level", "project level overhead"].includes(s)) return "PROJECT";
  if (["no", "n", "false", "0"].includes(s)) return "OFF";
  return undefined;
}
/** Cell text for the "General Management" column. */
export const gmCell = (r: GmRes) => { const l = gmLevelOf(r); return l ? `Yes (${GM_LEVEL[l].short})` : ""; };

/** No. of Projects (Manas, 19 Dec): distinct programs where the person's allocations add up to 1% or more. */
export function projectCount(allocations: { programId: string; pct: number }[]): number {
  const by = new Map<string, number>();
  for (const a of allocations) by.set(a.programId, (by.get(a.programId) ?? 0) + a.pct);
  return [...by.values()].filter((v) => v >= 1).length;
}

export const STAFF_STATUS = {
  ACTIVE: { label: "Active", loz: "done" },
  BENCH: { label: "On Bench", loz: "risk" },
  NOTICE: { label: "Notice Period", loz: "risk" },
  RESIGNED: { label: "Resigned", loz: "late" },
  LONG_LEAVE: { label: "Long Leave", loz: "prog" },
  EXITED: { label: "Exited", loz: "todo" },
} as const;
export type StaffStatus = keyof typeof STAFF_STATUS;
/** Who may edit a person's master data (name, Employee ID, email, type, designation, location, joined on, weekly hours):
 *  Admin, HR and Portfolio Manager for anyone; a Program Manager for people allocated to their program or not allocated at all.
 *  Pay (compensation type and amount) also needs canSeePay. */
export function canEditResource(v: Pick<Viewer, "orgRole" | "memberships">, p: Pick<Person, "allocations">): boolean {
  if ((["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR"] as Role[]).includes(v.orgRole)) return true;
  const pgm = v.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR").map((m) => m.programId);
  if (!pgm.length) return false;
  return !p.allocations.length || p.allocations.some((a) => pgm.includes(a.programId));
}
/** The Resource Type whose people belong to a Contractor Company (locked in Masters). */
export const CONTRACTOR_TYPE = "Contractor";
/** Suggested access role for a Project Role (only a suggestion when adding someone; the two stay separate). */
export function suggestAccessRole(projectRole: string | null | undefined): Role | null {
  const p = (projectRole ?? "").toLowerCase();
  if (!p) return null;
  if (p.includes("program manager")) return "PROGRAM_MGR";
  if (p.includes("project manager") || p.includes("delivery manager")) return "DELIVERY_MGR";
  if (p.includes("module lead") || p.includes("team lead") || p.includes("architect")) return "MODULE_LEAD";
  return "ENGINEER";
}
/** A person's email for lists: the resource's own, else their Pulse login's. */
export const emailOf = (r: { email?: string | null; user?: { email: string } | null }) => r.email || r.user?.email || "";
/** Manas (19 Dec): a person with no email shows in red. Add `noEmailCls(email)` to the name's element; open positions are not people, so leave them out. */
export const NO_EMAIL_TITLE = "No email address set up: this person can't sign in or get emails. Add one on their profile or in Admin › Resource Contacts.";
export const noEmailCls = (email: string | null | undefined) => (email && email.trim() ? "" : "no-email");
/** Allocation still free for one program row: 100 minus every other program's share. */
export const freeFor = (current: { programId: string; pct: number }[], programId: string) =>
  Math.max(0, 100 - current.filter((a) => a.programId !== programId).reduce((s, a) => s + a.pct, 0));

/** Staffing actions (release to bench, status change, resource requests): Program and Portfolio Manager, Admin, HR. */
export const canStaff = (r: Role) => (["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "HR_HEAD"] as Role[]).includes(r);

// ---------------------------------------------------------------- timesheets
export const TS_STATUS = ["DRAFT", "SUBMITTED", "PM_APPROVED", "HR_VERIFIED", "PROCESSED", "REJECTED"] as const;
export type TsStatus = (typeof TS_STATUS)[number];
export const TS_LABEL: Record<TsStatus, string> = {
  DRAFT: "Draft", SUBMITTED: "Submitted", PM_APPROVED: "PM Approved", HR_VERIFIED: "HR Verified", PROCESSED: "Processed", REJECTED: "Rejected",
};
export const TS_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const TS_CATEGORIES = ["Meeting or Workshop", "Training", "Travel to Site", "Internal (Non-Billable)"];
export const NON_BILLABLE = "Internal (Non-Billable)";

export type TsAction = "SUBMIT" | "APPROVE" | "REJECT" | "VERIFY" | "HR_RETURN" | "PROCESS" | "FIN_RETURN";
const TS_MOVES: Record<TsAction, { from: TsStatus[]; to: TsStatus; label: string }> = {
  SUBMIT: { from: ["DRAFT", "REJECTED"], to: "SUBMITTED", label: "Submit" },
  APPROVE: { from: ["SUBMITTED"], to: "PM_APPROVED", label: "Approve" },
  REJECT: { from: ["SUBMITTED"], to: "REJECTED", label: "Reject and Return" },
  VERIFY: { from: ["PM_APPROVED"], to: "HR_VERIFIED", label: "Verify" },
  HR_RETURN: { from: ["PM_APPROVED"], to: "SUBMITTED", label: "Return to Program Manager" },
  PROCESS: { from: ["HR_VERIFIED"], to: "PROCESSED", label: "Process" },
  FIN_RETURN: { from: ["HR_VERIFIED"], to: "PM_APPROVED", label: "Return to HR" },
};
export const tsActionLabel = (a: TsAction) => TS_MOVES[a].label;
/** Approvers: Program Manager, Delivery Manager, Module Lead of the program (auth note), plus Portfolio Manager and Admin. */
export const TS_APPROVERS: Role[] = ["PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD", "PORTFOLIO_MGR", "ADMIN"];
export const TS_HR: Role[] = ["HR_HEAD", "HR_EXEC", "ADMIN"];
export const TS_FINANCE: Role[] = ["CFO", "ADMIN"];

/**
 * May someone with `role` in the timesheet's program (or org role for HR/Finance) do `action`? `isOwner` = their own sheet.
 * Nobody approves their own timesheet.
 */
export function canTsAction(action: TsAction, status: TsStatus, o: { isOwner: boolean; programRole: Role | null; orgRole: Role }): boolean {
  if (!TS_MOVES[action].from.includes(status)) return false;
  const pr = o.programRole;
  switch (action) {
    case "SUBMIT": return o.isOwner;
    case "APPROVE": case "REJECT": return !o.isOwner && ((pr != null && TS_APPROVERS.includes(pr)) || o.orgRole === "ADMIN");
    case "VERIFY": case "HR_RETURN": return !o.isOwner && TS_HR.includes(o.orgRole);
    case "PROCESS": case "FIN_RETURN": return !o.isOwner && TS_FINANCE.includes(o.orgRole);
  }
}
export const tsNext = (a: TsAction) => TS_MOVES[a].to;
export const TS_ACTIONS = Object.keys(TS_MOVES) as TsAction[];

export type TsLine = { category: string | null; hours: number[] };
export const lineHours = (l: TsLine) => l.hours.reduce((a, b) => a + (Number(b) || 0), 0);
export const sheetHours = (ls: TsLine[]) => ls.reduce((a, l) => a + lineHours(l), 0);
export const billableHours = (ls: TsLine[]) => ls.filter((l) => l.category !== NON_BILLABLE).reduce((a, l) => a + lineHours(l), 0);
/** Checks before submit: a day over 12 h, hours on a leave day, nothing entered. */
export function tsWarnings(ls: TsLine[], leaveDayIdx: number[] = []): string[] {
  const w: string[] = [];
  if (sheetHours(ls) === 0) w.push("No hours entered.");
  TS_DAYS.forEach((d, i) => {
    const h = ls.reduce((a, l) => a + (Number(l.hours[i]) || 0), 0);
    if (h > 12) w.push(`${d}: ${h} h is more than 12 h.`);
    if (h > 0 && leaveDayIdx.includes(i)) w.push(`${d}: hours booked on a leave day.`);
  });
  return w;
}

// ---------------------------------------------------------------- performance (auth note; weights are Claude's proposal)
const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
/** Weighted score over the parts that have data (null = no data yet); weights of missing parts are spread over the rest. */
export function weighted(parts: [number, number | null][]): number | null {
  const have = parts.filter(([, v]) => v != null && Number.isFinite(v)) as [number, number][];
  const w = have.reduce((a, [x]) => a + x, 0);
  return w ? clamp((100 * have.reduce((a, [x, v]) => a + x * Math.max(0, Math.min(1, v)), 0)) / w) : null;
}
type Share = number | null;
/** Each input is a 0..1 share. Discipline = 25% attendance marked + 25% meetings attended + 25% task updates on time + 15% timesheet by Monday 12:00 + 10% leave applied 3+ days ahead. */
export const disciplineScore = (s: { marked: Share; meetings: Share; updates: Share; timesheet: Share; leaveAhead: Share }) =>
  weighted([[0.25, s.marked], [0.25, s.meetings], [0.25, s.updates], [0.15, s.timesheet], [0.1, s.leaveAhead]]);
/** Productivity = 35% on-time completion + 20% effort accuracy + 25% throughput vs committed + 20% quality. */
export const productivityScore = (s: { onTime: Share; effortAccuracy: Share; throughput: Share; quality: Share }) =>
  weighted([[0.35, s.onTime], [0.2, s.effortAccuracy], [0.25, s.throughput == null ? null : Math.min(1, s.throughput)], [0.2, s.quality]]);
export function band(score: number) {
  if (score >= 85) return { label: "Strong", loz: "done" };
  if (score >= 70) return { label: "Steady", loz: "prog" };
  if (score >= 55) return { label: "Watch", loz: "risk" };
  return { label: "Needs Attention", loz: "late" };
}
/** Performance (Manas, 18 Dec): everyone sees their own; Module Lead, Delivery, Program, Portfolio Manager their team; CEO, CFO, Admin everyone. Customers never. HR not listed. */
export function canSeePerformance(v: Viewer, p: Person): boolean {
  if (isCust(v.orgRole)) return false;
  if (v.resourceId === p.id) return true;
  if ((["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR"] as Role[]).includes(v.orgRole)) return true;
  if (p.managerId === v.userId) return true;
  const roles = progRoles(v, p);
  if (roles.includes("PROGRAM_MGR") || roles.includes("DELIVERY_MGR") || roles.includes("PORTFOLIO_MGR")) return true;
  return leadsModuleOf(v, p);
}

// ---------------------------------------------------------------- HR
export const HR_STAGES = ["SOURCED", "SCREENING", "L1", "L2", "CLIENT", "OFFER", "JOINED"] as const;
export const HR_OUT = ["REJECTED", "DROPPED"] as const;
export const STAGE_LABEL: Record<string, string> = {
  SOURCED: "Sourced", SCREENING: "Screening", L1: "L1 Technical", L2: "L2 Managerial", CLIENT: "Client Interview", OFFER: "Offer",
  JOINED: "Joined", REJECTED: "Rejected", DROPPED: "Dropped",
};
export const HR_SOURCES = ["Naukri", "LinkedIn", "Referral", "Agency", "Careers Page", "Internal"];
export const REQ_STATUS_LOZ: Record<string, string> = { OPEN: "prog", SOURCING: "risk", FILLED: "done", CANCELLED: "todo" };
export const canHrEdit = (r: Role) => (["HR_HEAD", "HR_EXEC", "ADMIN"] as Role[]).includes(r);
/** Compensation and HR cost: money roles plus Head of HR. */
export const canSeePay = (r: Role) => (["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "HR_HEAD"] as Role[]).includes(r);
/** Monthly cost of a person: hourly x 22 days x 6 h (auth note). */
export const monthlyCost = (compType: string | null, amount: number | null) => (amount == null ? 0 : compType === "HOURLY" ? amount * 22 * 6 : amount);
/** Utilisation: booked % per billable person, capped at 100 each, averaged. */
export const utilisation = (booked: number[]) => (booked.length ? booked.reduce((a, b) => a + Math.min(100, b), 0) / booked.length : 0);

/** CSV helpers for imports and downloads (Excel opens and saves CSV). */
export function toCsv(rows: (string | number | null | undefined)[][]) {
  const q = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
