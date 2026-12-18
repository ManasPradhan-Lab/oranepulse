// Who may do what in the delivery records (module M2). Pure: built only from the permission matrix in
// src/lib/permissions.ts, so the matrix in Admin stays the single source. Unit-tested in tests/delivery-rights.test.ts.
//
// Choices made here (say so in Admin docs if they change):
// - Requirements: the matrix gives Program and Portfolio Managers "A" (approve). Internal approvers also edit Gaps
//   (they import FRDs and move stages); customer approvers (Sponsor, CPM) only sign off.
// - Risks are internal: customers never see the risk register (shared design note, Ask Pulse permission rules).
// - Decisions follow Plan or Dependencies edit rights, so the Customer Project Manager can record a decision.
// - Deliverables and Scope are edited by Plan editors; deliverable sign-off uses the Requirements approve right.
// - Financial vault: the FINANCIAL_VAULT area and the money rule (CEO, CFO, Admin, Portfolio and Program Manager).
import type { Role } from "@prisma/client";
import { canApprove, canEdit, canSeeMoney, canView, isCustomer, ownOnly } from "@/lib/permissions";

export function deliveryRights(role: Role) {
  const cust = isCustomer(role);
  return {
    customer: cust,
    req: { view: canView(role, "REQUIREMENTS"), edit: canEdit(role, "REQUIREMENTS") || (canApprove(role, "REQUIREMENTS") && !cust), approve: canApprove(role, "REQUIREMENTS") },
    dep: { view: canView(role, "DEPENDENCIES"), edit: canEdit(role, "DEPENDENCIES"), ownOnly: ownOnly(role, "DEPENDENCIES"), matrix: canEdit(role, "DEPENDENCIES") && !cust },
    risk: { view: canView(role, "PLAN") && !cust, edit: canEdit(role, "PLAN") && !cust },
    decision: { view: canView(role, "PLAN"), edit: canEdit(role, "PLAN") || canEdit(role, "DEPENDENCIES") },
    deliverable: { view: canView(role, "PLAN"), edit: canEdit(role, "PLAN") && !cust, approve: canApprove(role, "REQUIREMENTS") },
    scope: { view: canView(role, "PLAN"), edit: canEdit(role, "PLAN") && !cust },
    docs: {
      view: canView(role, "PROJECT_VAULT"), edit: canEdit(role, "PROJECT_VAULT"), ownOnly: ownOnly(role, "PROJECT_VAULT"),
      finView: canView(role, "FINANCIAL_VAULT") && canSeeMoney(role), finEdit: canEdit(role, "FINANCIAL_VAULT") && canSeeMoney(role),
    },
  };
}
export type DeliveryRights = ReturnType<typeof deliveryRights>;

/** May this role upload into / change a document in a vault? `mine` = the user created the document. */
export function canWriteDoc(r: DeliveryRights, vault: string, mine: boolean) {
  if (vault === "FINANCIAL") return r.docs.finEdit;
  return r.docs.edit || (r.docs.ownOnly && mine);
}
export function canSeeVault(r: DeliveryRights, vault: string) {
  return vault === "FINANCIAL" ? r.docs.finView : r.docs.view;
}
