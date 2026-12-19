// Sidebar registry. Every module (ported from pulse-v1 or new) adds ONE entry here; the shell shows it only to roles
// that can see its permission area. Set ready: true when the module's route exists. See README "Adding a module".
import type { Role } from "@prisma/client";
import { canView, isCustomer, type Area } from "@/lib/permissions";

export type NavItem = {
  id: string;
  label: string; // Title Case (shared design note 1b)
  href: string;
  /** Visible when any of the user's roles can view this area. Omit for items everyone internal sees. */
  area?: Area;
  /** Or an explicit role list (wins over area). */
  roles?: Role[];
  /** Shown in the customer portal sidebar. */
  customer?: boolean;
  /** Customer-only item (hidden from internal users). */
  customerOnly?: boolean;
  ready: boolean;
  /** Thread or owner porting it, shown as a tooltip while not ready. */
  owner?: string;
};

export const NAV: NavItem[] = [
  { id: "mypulse", label: "MyPulse", href: "/", ready: true },
  { id: "overview", label: "Overview", href: "/", customer: true, customerOnly: true, ready: true },
  { id: "dashboards", label: "Dashboards", href: "/dashboards", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"], ready: true },
  { id: "programs", label: "Programs", href: "/programs", area: "PLAN", customer: true, ready: true },
  { id: "requirements", label: "Requirements", href: "/requirements", area: "REQUIREMENTS", customer: true, ready: true },
  { id: "tasks", label: "Tasks", href: "/tasks", area: "PLAN", ready: true },
  { id: "waiting", label: "Waiting On You", href: "/waiting", customer: true, customerOnly: true, ready: true },
  { id: "dependencies", label: "Dependencies", href: "/dependencies", area: "DEPENDENCIES", customer: true, ready: true },
  { id: "risks", label: "Risks", href: "/risks", area: "PLAN", ready: true },
  { id: "decisions", label: "Decisions", href: "/decisions", area: "PLAN", customer: true, ready: true },
  { id: "deliverables", label: "Deliverables", href: "/deliverables", area: "PLAN", customer: true, ready: true },
  { id: "meetings", label: "Meetings", href: "/meetings", area: "MEETINGS", customer: true, ready: true },
  { id: "documents", label: "Documents", href: "/documents", area: "PROJECT_VAULT", customer: true, ready: true },
  { id: "tags", label: "Tags", href: "/tags", area: "PLAN", customer: true, ready: true },
  { id: "tickets", label: "Tickets", href: "/tickets", area: "TICKETS", customer: true, ready: true },
  { id: "crs", label: "Change Board", href: "/change-board", area: "CHANGE_REQUESTS", customer: true, ready: true },
  { id: "resources", label: "Resources", href: "/resources", area: "RESOURCES", ready: true },
  { id: "handover", label: "Handover", href: "/handover", roles: ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"], ready: true },
  { id: "attendance", label: "Attendance", href: "/attendance", ready: true },
  { id: "timesheets", label: "Timesheets", href: "/timesheets", roles: ["ADMIN", "CFO", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD", "ENGINEER", "CONTRACTOR", "HR_HEAD", "HR_EXEC"], ready: true },
  { id: "hr", label: "HR", href: "/hr", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD", "HR_HEAD", "HR_EXEC"], ready: true },
  { id: "vault", label: "Vault", href: "/vault", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD", "ENGINEER", "CONTRACTOR", "HR_HEAD", "HR_EXEC"], ready: true },
  { id: "pnl", label: "P&L", href: "/pnl", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"], ready: true },
  { id: "reports", label: "Reports", href: "/reports", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"], ready: true },
  { id: "access", label: "Access Requests", href: "/admin/access", roles: ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"], ready: true },
  { id: "masters", label: "Masters", href: "/masters", roles: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR"], ready: true },
  { id: "admin", label: "Admin", href: "/admin", area: "ADMIN", ready: true },
];

/** The sidebar for a user: their org role plus every program role they hold. */
export function navFor(orgRole: Role, programRoles: Role[]): NavItem[] {
  const roles = [orgRole, ...programRoles];
  const customer = isCustomer(orgRole);
  return NAV.filter((n) => {
    if (customer ? !n.customer : n.customerOnly) return false;
    if (n.roles) return roles.some((r) => n.roles!.includes(r));
    if (n.area) return roles.some((r) => canView(r, n.area!));
    return true;
  });
}
