// Admin › Users "Add Users" grid: pure parsing of a typed or pasted row (no database), shared by the grid, the server and tests.
import type { Role } from "@prisma/client";
import { ALL_ROLES, isCustomer, ROLE_LABEL } from "./permissions";

/** The internal organization (users with no customer). */
export const ORANE_ORG = "Orane";

export type UserRow = { id?: string; name?: string; email?: string; role?: string; title?: string; org?: string; program?: string; programRole?: string };
export const USER_COLS: { key: keyof UserRow; label: string; required?: boolean; width: number }[] = [
  { key: "name", label: "Full Name", required: true, width: 200 },
  { key: "email", label: "Work Email", required: true, width: 230 },
  { key: "role", label: "Org Role", required: true, width: 190 },
  { key: "title", label: "Title / Designation", width: 190 },
  { key: "org", label: "Organization", width: 210 },
  { key: "program", label: "Program Code", width: 130 },
  { key: "programRole", label: "Program Role", width: 190 },
];

/** "Engineer", "engineer", "ENGINEER" or "Customer Project Manager (CPM)" → the role code. */
export function toRole(s?: string): Role | undefined {
  const t = (s ?? "").trim();
  if (!t) return undefined;
  const code = t.toUpperCase().replace(/[\s-]+/g, "_");
  return ALL_ROLES.find((r) => r === code || ROLE_LABEL[r].toLowerCase() === t.toLowerCase() || ROLE_LABEL[r].replace(/\s*\(.*\)$/, "").toLowerCase() === t.toLowerCase());
}

/** Nothing typed yet (the Organization pre-filled from the filter does not count). */
export const isBlank = (r: UserRow) => !r.id && USER_COLS.every((c) => c.key === "org" || !(r[c.key] ?? "").trim());

export type CheckedRow = { name: string; email: string; role: Role; title: string | null; customerId: string | null; program?: { id: string; role: Role } };

/** Checks one row. `customers` = id + name, `programs` = id + code + customerId. Returns the cleaned row or the first problem. */
export function checkUserRow(
  r: UserRow,
  customers: { id: string; name: string }[],
  programs: { id: string; code: string; customerId: string | null }[],
): { ok: true; row: CheckedRow } | { ok: false; error: string } {
  const name = (r.name ?? "").trim(), email = (r.email ?? "").trim().toLowerCase();
  if (name.length < 2) return { ok: false, error: "Add the full name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Add a valid work email." };
  const role = toRole(r.role);
  if (!role) return { ok: false, error: r.role?.trim() ? `"${r.role}" is not an Org Role.` : "Pick the Org Role." };
  const orgText = (r.org ?? "").trim();
  let customerId: string | null = null;
  if (orgText && orgText.toLowerCase() !== ORANE_ORG.toLowerCase()) {
    const c = customers.find((x) => x.name.toLowerCase() === orgText.toLowerCase() || x.id.toLowerCase() === orgText.toLowerCase());
    if (!c) return { ok: false, error: `"${orgText}" is not an organization. Add customers in Masters.` };
    customerId = c.id;
  }
  let program: CheckedRow["program"];
  const code = (r.program ?? "").trim();
  if (code) {
    const p = programs.find((x) => x.code.toLowerCase() === code.toLowerCase());
    if (!p) return { ok: false, error: `No program with code "${code}".` };
    const pRole = toRole(r.programRole) ?? role;
    if (r.programRole?.trim() && !toRole(r.programRole)) return { ok: false, error: `"${r.programRole}" is not a role.` };
    if (isCustomer(pRole) !== isCustomer(role)) return { ok: false, error: "Program Role and Org Role must both be customer or both Orane roles." };
    if (customerId && p.customerId !== customerId) return { ok: false, error: `${p.code} is not a program of this organization.` };
    if (!customerId && isCustomer(role) && p.customerId) customerId = p.customerId;
    program = { id: p.id, role: pRole };
  }
  if (isCustomer(role) && !customerId) return { ok: false, error: "Customer roles need their organization (the customer)." };
  if (!isCustomer(role) && customerId) return { ok: false, error: "Customer organizations only get customer roles (Sponsor, CPM, Customer Resource)." };
  return { ok: true, row: { name, email, role, title: (r.title ?? "").trim() || null, customerId, program } };
}
