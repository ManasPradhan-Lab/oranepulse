// Ticket rules: types, statuses, flows, who may do what. Pure (no DB); unit-tested in tests/ams-tickets.test.ts.
import type { Role, TicketType } from "@prisma/client";
import { canEdit, canView, isCustomer, ownOnly } from "@/lib/permissions";
import type { RefCode } from "@/lib/refs";

export const TYPE_LABEL: Record<TicketType, string> = { INCIDENT: "Incident", SR: "Service Request", UAT_ISSUE: "UAT Issue" };
export const TYPE_CODE: Record<TicketType, RefCode> = { INCIDENT: "INC", SR: "SR", UAT_ISSUE: "UAT" };
export const PRIORITIES = ["P1", "P2", "P3", "P4"] as const;
export const CHANNELS = ["PORTAL", "IN_APP", "EMAIL", "PHONE"] as const;
export const CHANNEL_LABEL: Record<string, string> = { PORTAL: "Portal", IN_APP: "In-App", EMAIL: "Email", PHONE: "Phone" };

export const STATUS_LABEL: Record<string, string> = {
  NEW: "New", IN_PROGRESS: "In Progress", AWAITING_CUSTOMER: "Awaiting Customer", RESOLVED: "Resolved", CLOSED: "Closed",
  CONVERTED_TO_CR: "Converted to CR", TRIAGE: "Triage", FIXING: "Fixing", READY_FOR_RETEST: "Ready for Retest",
};
/** Lozenge class (globals.css .loz) per status. */
export const STATUS_TONE: Record<string, string> = {
  NEW: "", IN_PROGRESS: "prog", AWAITING_CUSTOMER: "risk", RESOLVED: "done", CLOSED: "done", CONVERTED_TO_CR: "purple",
  TRIAGE: "", FIXING: "prog", READY_FOR_RETEST: "risk",
};

export const AMS_FLOW = ["NEW", "IN_PROGRESS", "AWAITING_CUSTOMER", "RESOLVED", "CLOSED"];
export const UAT_FLOW = ["NEW", "TRIAGE", "FIXING", "READY_FOR_RETEST", "CLOSED"];
export const flowFor = (t: TicketType) => (t === "UAT_ISSUE" ? UAT_FLOW : AMS_FLOW);
export const OPEN = (s: string) => !["RESOLVED", "CLOSED", "CONVERTED_TO_CR"].includes(s);
/** Resolved tickets can be reopened for this many days (resolved email promises it). */
export const REOPEN_DAYS = 5;

/** Status changes allowed for a side. Internal staff move freely along the flow; customers have a few fixed moves. */
export function allowedNext(type: TicketType, status: string, customer: boolean, resolvedAt?: Date | null, now = new Date()): string[] {
  if (status === "CONVERTED_TO_CR") return [];
  const reopenable = !!resolvedAt && +now - +resolvedAt <= REOPEN_DAYS * 864e5;
  if (customer) {
    if (type === "UAT_ISSUE") return status === "READY_FOR_RETEST" ? ["CLOSED", "FIXING"] : [];
    if (status === "RESOLVED") return reopenable ? ["CLOSED", "IN_PROGRESS"] : ["CLOSED"];
    return [];
  }
  if (status === "CLOSED") return type === "UAT_ISSUE" ? ["FIXING"] : reopenable ? ["IN_PROGRESS"] : [];
  return flowFor(type).filter((s) => s !== status);
}

export type TicketAccess = {
  view: boolean;
  customer: boolean;
  /** Change status, priority, assignee, CC list, log hours, write internal notes, convert to CR. */
  work: boolean;
  /** Post a public reply (customers: on tickets they can see; internal: workers). */
  reply: boolean;
  /** Raise new tickets in this program. */
  raise: boolean;
};

/**
 * Access to one ticket (or the ticket area when `t` is omitted) for a role in the ticket's program.
 * Matrix area TICKETS: E edit, O own (Engineer/Contractor work only tickets assigned to them), V view.
 * Customer Resources see tickets they raised and every UAT issue; other customer roles see the program's tickets.
 */
export function ticketAccess(role: Role | null, userId: string, t?: { type: TicketType; raisedById: string | null; assigneeId: string | null }): TicketAccess {
  const none = { view: false, customer: false, work: false, reply: false, raise: false };
  if (!role || !canView(role, "TICKETS")) return none;
  const customer = isCustomer(role);
  if (customer) {
    const view = !t || role !== "CUST_RESOURCE" || t.type === "UAT_ISSUE" || t.raisedById === userId;
    const e = canEdit(role, "TICKETS");
    return { view, customer, work: false, reply: view && e, raise: e };
  }
  const work = canEdit(role, "TICKETS") || (ownOnly(role, "TICKETS") && !!t && t.assigneeId === userId);
  return { view: true, customer, work, reply: work, raise: canEdit(role, "TICKETS") || ownOnly(role, "TICKETS") };
}

/** May configure SLA policy, escalation matrix and email rules: Admin, Portfolio, Program and Delivery Managers. */
export const canConfigureAms = (r: Role | null) => !!r && ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"].includes(r);
/** May create or change AMS contracts (commercial terms): the Financial Vault and Contracts editors. */
export const canEditContracts = (r: Role | null) => !!r && canEdit(r, "FINANCIAL_VAULT");
