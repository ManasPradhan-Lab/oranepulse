// Who may see and change a meeting. Pure (no DB) so it is unit-tested; queries.ts and actions.ts call it.
// Program meetings follow the MEETINGS area of the permission matrix with the person's role in that program.
// O-level roles (Engineer, Contractor, Customer Resource) edit only meetings they created. Customers see only
// meetings marked "Customer". General meetings (town hall, all hands: no program) are for every internal user.
import type { Role } from "@prisma/client";
import { canEdit, canView, isCustomer, ownOnly, roleIn } from "@/lib/permissions";

type U = { id: string; orgRole: Role; memberships: { programId: string; role: Role }[] };
type M = { programId: string | null; customer: boolean; createdById: string | null };

const GENERAL_EDITORS: Role[] = ["CEO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "HR_HEAD"];

export function meetingRights(u: U, m: M): { view: boolean; edit: boolean; role: Role | null } {
  if (!m.programId) {
    if (isCustomer(u.orgRole)) return { view: false, edit: false, role: null };
    return { view: true, edit: GENERAL_EDITORS.includes(u.orgRole) || m.createdById === u.id, role: u.orgRole };
  }
  const role = roleIn(u, m.programId);
  if (!role || !canView(role, "MEETINGS")) return { view: false, edit: false, role };
  if (isCustomer(role) && !m.customer) return { view: false, edit: false, role };
  const edit = canEdit(role, "MEETINGS") || (ownOnly(role, "MEETINGS") && m.createdById === u.id);
  return { view: true, edit, role };
}

/** May the user create a meeting in this program (null = General)? */
export function canCreateMeeting(u: U, programId: string | null): boolean {
  if (!programId) return !isCustomer(u.orgRole) && GENERAL_EDITORS.includes(u.orgRole);
  const role = roleIn(u, programId);
  return !!role && (canEdit(role, "MEETINGS") || ownOnly(role, "MEETINGS"));
}
