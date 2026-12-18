// Change Board rules (shared note section 4, "CHANGE BOARD"). Pure (no DB); unit-tested in tests/ams-change-board.test.ts.
// Stages: Draft > Impact Assessment > Internal Approval > Customer Approval > Contract Update > In Delivery >
// Customer Acceptance > Invoiced > Closed. Side exits: Rejected, Deferred; Internal Approval can send back.
// Contract Update is skipped when the CR is not billable. Customers see price, schedule and milestone impact, never cost or margin.
import type { Role } from "@prisma/client";
import { canApprove, canSeeMoney, canView, isCustomer } from "@/lib/permissions";

export const STAGES = [
  "DRAFT", "IMPACT_ASSESSMENT", "INTERNAL_APPROVAL", "CUSTOMER_APPROVAL", "CONTRACT_UPDATE", "IN_DELIVERY",
  "CUSTOMER_ACCEPTANCE", "INVOICED", "CLOSED",
] as const;
export const SIDE_EXITS = ["REJECTED", "DEFERRED"] as const;
export type Stage = (typeof STAGES)[number] | (typeof SIDE_EXITS)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  DRAFT: "Draft", IMPACT_ASSESSMENT: "Impact Assessment", INTERNAL_APPROVAL: "Internal Approval",
  CUSTOMER_APPROVAL: "Customer Approval", CONTRACT_UPDATE: "Contract Update", IN_DELIVERY: "In Delivery",
  CUSTOMER_ACCEPTANCE: "Customer Acceptance", INVOICED: "Invoiced", CLOSED: "Closed", REJECTED: "Rejected", DEFERRED: "Deferred",
};
export const STAGE_TONE: Record<Stage, string> = {
  DRAFT: "", IMPACT_ASSESSMENT: "prog", INTERNAL_APPROVAL: "risk", CUSTOMER_APPROVAL: "risk", CONTRACT_UPDATE: "purple",
  IN_DELIVERY: "prog", CUSTOMER_ACCEPTANCE: "risk", INVOICED: "done", CLOSED: "done", REJECTED: "late", DEFERRED: "",
};
/** Board columns (several stages share one). */
export const BOARD_COLUMNS: [string, Stage[]][] = [
  ["New", ["DRAFT", "IMPACT_ASSESSMENT"]],
  ["In Approval", ["INTERNAL_APPROVAL", "CUSTOMER_APPROVAL"]],
  ["Approved", ["CONTRACT_UPDATE", "IN_DELIVERY"]],
  ["Acceptance and Billing", ["CUSTOMER_ACCEPTANCE", "INVOICED"]],
  ["Closed", ["CLOSED", "REJECTED", "DEFERRED"]],
];
/** In approval: counts as pipeline on CFO and Portfolio views. */
export const PIPELINE: Stage[] = ["DRAFT", "IMPACT_ASSESSMENT", "INTERNAL_APPROVAL", "CUSTOMER_APPROVAL"];
/** Approved and live: already part of the contract value. */
export const LIVE: Stage[] = ["CONTRACT_UPDATE", "IN_DELIVERY", "CUSTOMER_ACCEPTANCE", "INVOICED", "CLOSED"];

export const SOURCE_LABEL: Record<string, string> = {
  AMS_TICKET: "AMS Ticket", GAP: "Gap", MILESTONE: "Milestone", CUSTOMER_REQUEST: "Customer Request", INTERNAL: "Internal",
};
export const BILLING_LABEL: Record<string, string> = {
  BILLABLE: "Billable", RESERVED_HOURS: "From Reserved Hours", GOODWILL: "Goodwill (No Charge)", ABSORBED: "Absorbed by Orane",
};
export const PRICING_LABEL: Record<string, string> = { TM: "Time and Material", FIXED: "Fixed Price" };

/**
 * Approval limits are a per-program setting (Manas, 18 Dec: "keep a setting on a project"), in the program's own
 * currency (Program Settings: ams.crLimitDm, ams.crLimitPgm, ams.crLimitCpm, ams.crMarginFloor). These defaults
 * apply to any value a program has not set: internal
 * ≤ 5 L Delivery Manager, ≤ 25 L Program Manager, above Portfolio Manager; margin below 20% always Portfolio Manager;
 * customer ≤ 10 L CPM, above Customer Sponsor. INR figures are Manas's; other currencies are rough equivalents.
 */
export type Limits = { dm: number; pgm: number; cpm: number; marginFloor: number };
export const DEFAULT_LIMITS: Record<string, Omit<Limits, "marginFloor">> = {
  INR: { dm: 500_000, pgm: 2_500_000, cpm: 1_000_000 },
  USD: { dm: 6_000, pgm: 30_000, cpm: 12_000 },
  EUR: { dm: 5_500, pgm: 27_500, cpm: 11_000 },
};
export const DEFAULT_MARGIN_FLOOR = 20;
export const defaultLimits = (currency: string): Limits => ({ ...(DEFAULT_LIMITS[currency] ?? DEFAULT_LIMITS.USD), marginFloor: DEFAULT_MARGIN_FLOOR });

const RANK: Partial<Record<Role, number>> = { DELIVERY_MGR: 1, PROGRAM_MGR: 2, PORTFOLIO_MGR: 3, CEO: 4, ADMIN: 4, CUST_PM: 1, CUST_SPONSOR: 2 };

export type Effort = { hours: number; costRate: number; billRate: number };
export type Totals = { hours: number; cost: number; price: number; margin: number | null };

/** Price: fixed price, or hours × bill rate (T&M). Goodwill and absorbed CRs are not charged. */
export function crTotals(efforts: Effort[], pricing: string, fixedPrice: number | null, billing: string): Totals {
  const hours = efforts.reduce((a, e) => a + e.hours, 0);
  const cost = efforts.reduce((a, e) => a + e.hours * e.costRate, 0);
  const list = pricing === "FIXED" ? fixedPrice ?? 0 : efforts.reduce((a, e) => a + e.hours * e.billRate, 0);
  const price = billing === "GOODWILL" || billing === "ABSORBED" ? 0 : list;
  const margin = price > 0 ? Math.round(((price - cost) / price) * 100) : null;
  return { hours, cost, price, margin };
}

export function internalApprover(price: number, margin: number | null, L: Limits): Role {
  if (margin != null && margin < L.marginFloor) return "PORTFOLIO_MGR";
  return price <= L.dm ? "DELIVERY_MGR" : price <= L.pgm ? "PROGRAM_MGR" : "PORTFOLIO_MGR";
}
export function customerApprover(price: number, L: Limits): Role {
  return price <= L.cpm ? "CUST_PM" : "CUST_SPONSOR";
}
/** Does `role` reach the required approver? Internal roles never approve for the customer and the other way round. */
export function meets(role: Role, required: Role): boolean {
  if (isCustomer(role) !== isCustomer(required)) return false;
  return (RANK[role] ?? 0) >= (RANK[required] ?? 99);
}

/** After customer approval: billable CRs need a change order; others go straight to delivery. */
export const afterCustomerApproval = (billing: string): Stage => (billing === "BILLABLE" ? "CONTRACT_UPDATE" : "IN_DELIVERY");
/** After customer acceptance: billable CRs are invoiced; others close (reserved hours are drawn from the pool). */
export const afterAcceptance = (billing: string): Stage => (billing === "BILLABLE" ? "INVOICED" : "CLOSED");

export type CrAction = { to: Stage; label: string; primary?: boolean; kind?: "CHANGE_ORDER" };
export type CrFacts = { stage: string; billing: string; price: number; margin: number | null; limits: Limits; estimated: boolean };

/** May raise or move CRs on Orane's side: anyone internal who approves CRs, plus Module Leads. */
const oraneWorker = (r: Role) => !isCustomer(r) && (canApprove(r, "CHANGE_REQUESTS") || r === "MODULE_LEAD");

/** The buttons a role gets at the CR's stage, plus notes explaining who acts next. */
export function crActions(cr: CrFacts, role: Role): { actions: CrAction[]; notes: string[] } {
  const A: CrAction[] = [], notes: string[] = [];
  if (!canView(role, "CHANGE_REQUESTS")) return { actions: A, notes };
  const cust = isCustomer(role), orane = oraneWorker(role), fin = canSeeMoney(role);
  switch (cr.stage) {
    case "DRAFT":
      if (orane) A.push({ to: "IMPACT_ASSESSMENT", label: "Start Impact Assessment", primary: true }, { to: "REJECTED", label: "Reject" });
      else notes.push("Orane is estimating the effort and price.");
      break;
    case "IMPACT_ASSESSMENT":
      if (orane) A.push({ to: "INTERNAL_APPROVAL", label: "Submit for Internal Approval", primary: true }, { to: "DEFERRED", label: "Defer" }, { to: "REJECTED", label: "Reject" });
      else notes.push("Orane is estimating the effort and price.");
      if (orane && !cr.estimated) notes.push("Add effort lines (or a fixed price) before submitting.");
      break;
    case "INTERNAL_APPROVAL": {
      const q = internalApprover(cr.price, cr.margin, cr.limits);
      if (meets(role, q)) A.push({ to: "CUSTOMER_APPROVAL", label: "Approve and Send to Customer", primary: true }, { to: "IMPACT_ASSESSMENT", label: "Send Back" }, { to: "REJECTED", label: "Reject" });
      notes.push(`Needs ${APPROVER_LABEL[q]}${cr.margin != null && cr.margin < cr.limits.marginFloor && !cust ? ` because the margin is below the ${cr.limits.marginFloor}% floor` : ""}.`);
      break;
    }
    case "CUSTOMER_APPROVAL": {
      const q = customerApprover(cr.price, cr.limits);
      const next = afterCustomerApproval(cr.billing);
      if (cust && meets(role, q)) A.push({ to: next, label: "Approve Change", primary: true }, { to: "DEFERRED", label: "Defer" }, { to: "REJECTED", label: "Reject" });
      else if (fin) A.push({ to: next, label: "Record Customer Approval (Email or Signed Form)" });
      notes.push(`Needs the ${APPROVER_LABEL[q]}.`);
      break;
    }
    case "CONTRACT_UPDATE":
      if (fin) A.push({ to: "IN_DELIVERY", label: "Record Change Order and Start Delivery", primary: true, kind: "CHANGE_ORDER" });
      else notes.push("Waiting for the Program Manager to record the signed change order.");
      break;
    case "IN_DELIVERY":
      if (orane) A.push({ to: "CUSTOMER_ACCEPTANCE", label: "Delivered: Request Customer Acceptance", primary: true });
      else if (cust) notes.push("Orane is delivering the change.");
      break;
    case "CUSTOMER_ACCEPTANCE": {
      const next = afterAcceptance(cr.billing);
      if (cust && (role === "CUST_PM" || role === "CUST_SPONSOR")) A.push({ to: next, label: "Accept Delivery", primary: true }, { to: "IN_DELIVERY", label: "Not Accepted: Send Back" });
      else if (fin) A.push({ to: next, label: "Record Customer Acceptance" });
      else notes.push("Waiting for the customer to accept the delivery.");
      break;
    }
    case "INVOICED":
      if (fin) A.push({ to: "CLOSED", label: "Payment Received: Close", primary: true });
      break;
    case "DEFERRED":
      if (orane) A.push({ to: "IMPACT_ASSESSMENT", label: "Reopen" });
      break;
  }
  return { actions: A, notes };
}

export const APPROVER_LABEL: Partial<Record<Role, string>> = {
  DELIVERY_MGR: "Delivery Manager", PROGRAM_MGR: "Program Manager", PORTFOLIO_MGR: "Portfolio Manager",
  CUST_PM: "Customer Project Manager (CPM)", CUST_SPONSOR: "Customer Sponsor",
};

/** Who may raise a CR: Orane workers, and the customer's CPM or Sponsor. */
export const canRaiseCr = (r: Role) => canView(r, "CHANGE_REQUESTS") && (isCustomer(r) ? canApprove(r, "CHANGE_REQUESTS") : oraneWorker(r));
/** Who may edit the impact assessment (Draft and Impact Assessment stages). */
export const canAssessCr = (r: Role) => oraneWorker(r);

