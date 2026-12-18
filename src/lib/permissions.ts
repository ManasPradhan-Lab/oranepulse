// Access rules from the shared design note, section 3. Checked on the server for every query.
import type { Role } from "@prisma/client";

export const ROLE_LABEL: Record<Role, string> = {
  CEO: "CEO", CFO: "CFO", ADMIN: "Admin", PORTFOLIO_MGR: "Portfolio Manager", PROGRAM_MGR: "Program Manager",
  DELIVERY_MGR: "Delivery Manager", MODULE_LEAD: "Module Lead", ENGINEER: "Engineer", CONTRACTOR: "Contractor",
  HR_HEAD: "Head of HR", HR_EXEC: "HR Executive", CUST_SPONSOR: "Customer Sponsor", CUST_PM: "Customer Project Manager",
  CUST_RESOURCE: "Customer Resource",
};

const MONEY: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"];
const ORG_WIDE: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR"];

/** Contracts, P&L, rates, compensation, resource performance. */
export const canSeeMoney = (r: Role) => MONEY.includes(r);
export const isCustomer = (r: Role) => r.startsWith("CUST_");
/** Sees every program without a membership. */
export const isOrgWide = (r: Role) => ORG_WIDE.includes(r);

/** Program ids the user may open, or "ALL". */
export function programScope(u: { orgRole: Role; memberships: { programId: string }[] }): string[] | "ALL" {
  return isOrgWide(u.orgRole) ? "ALL" : u.memberships.map((m) => m.programId);
}
export function canOpenProgram(u: { orgRole: Role; memberships: { programId: string }[] }, programId: string) {
  const s = programScope(u);
  return s === "ALL" || s.includes(programId);
}
