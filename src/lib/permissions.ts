// Access rules: shared design note section 3 + notes/pms-auth-and-permissions.md.
// Pure functions (no DB) so they can run anywhere and be unit-tested. Every server query must go through these.
import type { Role } from "@prisma/client";

export const ROLE_LABEL: Record<Role, string> = {
  CEO: "CEO", CFO: "CFO", ADMIN: "Admin", PORTFOLIO_MGR: "Portfolio Manager", PROGRAM_MGR: "Program Manager",
  DELIVERY_MGR: "Delivery Manager", MODULE_LEAD: "Module Lead", ENGINEER: "Engineer", CONTRACTOR: "Contractor",
  HR_HEAD: "Head of HR", HR_EXEC: "HR Executive", CUST_SPONSOR: "Customer Sponsor", CUST_PM: "Customer Project Manager (CPM)",
  CUST_RESOURCE: "Customer Resource",
};

export const ALL_ROLES = Object.keys(ROLE_LABEL) as Role[];
const MONEY: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"];
const ORG_WIDE: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "HR_HEAD", "HR_EXEC"];

/** Contracts, P&L, rates, compensation. */
export const canSeeMoney = (r: Role) => MONEY.includes(r);
export const isCustomer = (r: Role) => r.startsWith("CUST_");
/** Sees every program without a membership. HR sees programs only through the areas the matrix gives them. */
export const isOrgWide = (r: Role) => ORG_WIDE.includes(r);

// ---------------------------------------------------------------- permission matrix
/** Areas of the permission matrix (Admin > Permissions). Same order as the v1 prototype (people.js AREAS). */
export const AREAS = [
  "PLAN", "REQUIREMENTS", "DEPENDENCIES", "MEETINGS", "PROJECT_VAULT", "FINANCIAL_VAULT",
  "PNL", "RESOURCES", "PERFORMANCE", "TICKETS", "CHANGE_REQUESTS", "ADMIN",
] as const;
export type Area = (typeof AREAS)[number];

export const AREA_LABEL: Record<Area, string> = {
  PLAN: "Plan and Tasks", REQUIREMENTS: "Requirements and Sign-off", DEPENDENCIES: "Dependencies", MEETINGS: "Meetings",
  PROJECT_VAULT: "Project Vault", FINANCIAL_VAULT: "Financial Vault and Contracts", PNL: "P&L, Cost and Rates",
  RESOURCES: "Resources and Allocation", PERFORMANCE: "Resource Performance", TICKETS: "Tickets (AMS)",
  CHANGE_REQUESTS: "Change Requests", ADMIN: "Admin and Users",
};

/**
 * E edit · A approve (includes view) · V view · O own items: views the area, edits only items they own · - hidden.
 * Tasks stay visible to every project member (Manas's brief); O limits editing, not seeing.
 */
export type Level = "E" | "A" | "V" | "O" | "-";

// One letter per area, in AREAS order. Ported from pulse-v1/js/people.js (PERM).
const MATRIX: Record<Role, string> = {
  CEO:           "VVVVVVVVVVAV",
  CFO:           "VVVVVVVVVVAV",
  ADMIN:         "EEEEEEEEEEEE",
  PORTFOLIO_MGR: "EAEEEEEEVEA-",
  PROGRAM_MGR:   "EAEEEEEEVEA-",
  DELIVERY_MGR:  "EEEEE--E-EA-",
  MODULE_LEAD:   "EEEEE--V-EV-",
  ENGINEER:      "OOVOV----OV-",
  CONTRACTOR:    "O--OO----O--",
  HR_HEAD:       "------VEV---",
  HR_EXEC:       "-------V----",
  CUST_SPONSOR:  "VAVVV-----A-",
  CUST_PM:       "VAEEV----EA-",
  CUST_RESOURCE: "O-VOV----E--",
};

export function level(role: Role, area: Area): Level {
  return (MATRIX[role]?.[AREAS.indexOf(area)] ?? "-") as Level;
}

/** View: anything but hidden. */
export const canView = (role: Role, area: Area) => level(role, area) !== "-";
/** Edit any item in the area. */
export const canEdit = (role: Role, area: Area) => level(role, area) === "E";
/** Approve / sign off (Admin's E includes approve). */
export const canApprove = (role: Role, area: Area) => ["A", "E"].includes(level(role, area));
/** Edit one item: full editors, or O-level users on items they own. */
export const canEditItem = (role: Role, area: Area, ownsItem: boolean) =>
  canEdit(role, area) || (level(role, area) === "O" && ownsItem);
/** True when the role may change only its own items in this area. */
export const ownOnly = (role: Role, area: Area) => level(role, area) === "O";

// ---------------------------------------------------------------- program scope
type U = { orgRole: Role; memberships: { programId: string; role: Role }[]; focusProgramId?: string | null; globalAccess?: boolean; closedProgramIds?: string[]; openProgramIds?: string[] };

/** Global User (Manas 19 Dec, set by Admin): opens every program at their own org role's permission level, with no
 *  membership needed. It adds no rights: money still follows the role, and customer accounts can never be global. */
export const isGlobal = (u: { orgRole: Role; globalAccess?: boolean }) => isOrgWide(u.orgRole) || (!!u.globalAccess && !isCustomer(u.orgRole));

/** Every program id the user may open, or "ALL", ignoring the top-bar program switcher. Use for access checks. */
export function accessScope(u: U): string[] | "ALL" {
  return isGlobal(u) ? "ALL" : u.memberships.map((m) => m.programId);
}
/**
 * Program ids whose data the screens list, or "ALL". When the user has picked one program in the top-bar switcher
 * (Manas 19 Dec), this is just that program, so every list, dashboard and search follows it; "All Programs" = accessScope.
 */
export function programScope(u: U): string[] | "ALL" {
  const s = accessScope(u);
  const f = u.focusProgramId;
  if (f && (s === "ALL" || s.includes(f))) return [f];
  return withoutClosed(s, u);
}
/**
 * Closed programs (Manas 19 Dec) leave every list, picker and dashboard: they are reached only from the Closed
 * section at the bottom of /programs, or by picking one in the switcher. requireUser() fills the two id lists.
 */
export function withoutClosed(s: string[] | "ALL", u: { closedProgramIds?: string[]; openProgramIds?: string[] }): string[] | "ALL" {
  const closed = u.closedProgramIds;
  if (!closed?.length) return s;
  if (s === "ALL") return u.openProgramIds ?? "ALL";
  return s.filter((id) => !closed.includes(id));
}
export function canOpenProgram(u: U, programId: string) {
  const s = accessScope(u);
  return s === "ALL" || s.includes(programId);
}
/** The role that applies inside one program: the membership role, else the org role for org-wide users, else null (no access). */
export function roleIn(u: U, programId: string): Role | null {
  const m = u.memberships.find((x) => x.programId === programId);
  if (m) return m.role;
  return isGlobal(u) ? u.orgRole : null;
}

// ---------------------------------------------------------------- granting access (Request Access approvals)
const PGM_GRANTS: Role[] = ["MODULE_LEAD", "ENGINEER", "CONTRACTOR", "CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE"];
const PFM_GRANTS: Role[] = [...PGM_GRANTS, "PROGRAM_MGR", "DELIVERY_MGR"];

/**
 * May `granter` (their role in the program) give `wanted` to someone on `side`?
 * Program Managers grant up to Module Lead in their program; Portfolio Managers and Admin also grant Program and Delivery
 * Manager; only Admin grants org roles. Customer emails only get customer roles, and only customers get them.
 */
export function canGrant(granter: Role, wanted: Role, side: "ORANE" | "CUSTOMER" | "CONTRACTOR"): boolean {
  if (side === "CUSTOMER" ? !isCustomer(wanted) : isCustomer(wanted)) return false;
  if (side === "CONTRACTOR" && wanted !== "CONTRACTOR") return false;
  if (granter === "ADMIN") return true;
  if (granter === "PORTFOLIO_MGR") return PFM_GRANTS.includes(wanted);
  if (granter === "PROGRAM_MGR") return PGM_GRANTS.includes(wanted);
  return false;
}

// ---------------------------------------------------------------- landing screen by role
/** Where a role lands after sign-in (auth note). Timesheet landing for Contractors arrives with the timesheet module. */
export function landingPath(r: Role): string {
  switch (r) {
    case "CEO": return "/dashboards/ceo-execution";
    case "PORTFOLIO_MGR": return "/dashboards/portfolio";
    case "CFO": return "/dashboards/cfo";
    case "PROGRAM_MGR": case "DELIVERY_MGR": return "/dashboards/program";
    case "MODULE_LEAD": return "/dashboards/module";
    default: return "/"; // MyPulse; customers get their Overview on "/"
  }
}

// ---------------------------------------------------------------- program set-up
/** Create programs (Admin, Portfolio Manager, Program Manager). */
export const canCreateProgram = (orgRole: Role) => ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(orgRole);
/** Replace or update a whole plan by import (role inside the program). */
/** Clone a program from its program page (Manas 19 Dec: "admin can clone a program"). */
export const canCloneProgram = (orgRole: Role) => orgRole === "ADMIN";
export const canImportPlan = (role: Role) => ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"].includes(role);

/** Program Settings and closing a program: Program Manager and above inside the program. */
export function canManageProgram(role: Role) {
  return ["CEO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(role);
}
