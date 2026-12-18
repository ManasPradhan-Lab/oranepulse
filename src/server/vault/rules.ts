// Vault access rules (auth note, "Vault"). Pure, unit-tested.
// - Personal vault: every internal user; end-to-end encrypted, nobody else (Admin included) can read it.
// - Service accounts: Admin and Portfolio Managers manage all; Program Managers manage their programs' accounts.
//   Reveal: Admin, or a role listed on the account (the person's org role or their role in the account's program).
// - Team Access Register: Admin, Portfolio Manager, Program Manager (their programs). Never holds passwords.
// - Customers have no vault.
import type { Role } from "@prisma/client";
import { isCustomer, roleIn } from "@/lib/permissions";
import { parseCsvRecords } from "@/lib/csv";

type U = { id: string; orgRole: Role; memberships: { programId: string; role: Role }[] };

export const hasVault = (u: U) => !isCustomer(u.orgRole);

export function canManageAccounts(u: U, programId: string | null): boolean {
  if (u.orgRole === "ADMIN" || u.orgRole === "PORTFOLIO_MGR") return true;
  if (!programId) return false;
  const r = roleIn(u, programId);
  return r === "PROGRAM_MGR" || r === "PORTFOLIO_MGR";
}

export function canRevealAccount(u: U, a: { programId: string | null; revealRoles: string[]; ownerId: string | null }): boolean {
  if (isCustomer(u.orgRole)) return false;
  if (u.orgRole === "ADMIN" || a.ownerId === u.id) return true;
  const roles = [u.orgRole, ...(a.programId ? [roleIn(u, a.programId)] : [])].filter(Boolean) as Role[];
  return roles.some((r) => a.revealRoles.includes(r));
}

export const canSeeAccount = (u: U, a: { programId: string | null; revealRoles: string[]; ownerId: string | null }) =>
  canManageAccounts(u, a.programId) || canRevealAccount(u, a);

/** Programs whose register the user may see and edit; "ALL" for Admin and Portfolio Managers. */
export function registerScope(u: U): string[] | "ALL" | null {
  if (u.orgRole === "ADMIN" || u.orgRole === "PORTFOLIO_MGR") return "ALL";
  const ids = u.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR").map((m) => m.programId);
  return ids.length || u.orgRole === "PROGRAM_MGR" ? ids : null;
}

export const REGISTER_STATUSES = ["Active", "Expiring", "Requested", "Not Needed", "Remove"] as const;
export const CHANGE_DUE_DAYS = 90;
export const changeDue = (changedAt: Date, now = new Date()) => now.getTime() - changedAt.getTime() > CHANGE_DUE_DAYS * 864e5;

/** Flags for one register row: expiring within 30 days, still active for a leaver, pending request. */
export function registerFlag(e: { status: string; expiresOn: Date | null }, userActive: boolean | null, now = new Date()): string | null {
  if (userActive === false && e.status !== "Not Needed" && e.status !== "Remove") return "Leaver Still Has Access";
  if (e.expiresOn && e.expiresOn.getTime() < now.getTime()) return "Expired";
  if (e.expiresOn && e.expiresOn.getTime() - now.getTime() < 30 * 864e5) return "Expiring";
  if (e.status === "Requested") return "Requested";
  return null;
}

/** Register CSV (template columns: Person Email, Person Name, System, Login ID, Status, Expires On, Program Code, Note). */
export const parseRegisterCsv = parseCsvRecords;
export const REGISTER_TEMPLATE = "Person Email,Person Name,System,Login ID,Status,Expires On,Program Code,Note\nshivam@pulse.local,Shivam Kumar,SAP QAS,SHIVAMK,Active,2027-03-31,EEP,\n";
