import type { Role } from "@prisma/client";

/** Who gets the Excel button on list screens (Manas, 19 Dec: "project manager and above"): by org role, or by role in any program. */
const EXPORT_ROLES: Role[] = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"];
export function canExportLists(user: { orgRole: Role; memberships: { role: Role }[] }): boolean {
  return EXPORT_ROLES.includes(user.orgRole) || user.memberships.some((m) => EXPORT_ROLES.includes(m.role));
}
