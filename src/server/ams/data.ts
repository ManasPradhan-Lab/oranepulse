import "server-only";
// Server-side loading for the AMS module: programs a user can see tickets in, ticket + SLA, access checks.
import { notFound } from "next/navigation";
import type { Prisma, Role } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canOpenProgram, canView, programScope, roleIn } from "@/lib/permissions";
import { DEFAULT_CALENDAR, DEFAULT_ESCALATION, DEFAULT_SLA, slaState, type Calendar, type Policy } from "./sla";
import { ticketAccess } from "./tickets";

/** Programs where the user's role can see the area (TICKETS or CHANGE_REQUESTS), with that role. */
export async function programsFor(user: CurrentUser, area: "TICKETS" | "CHANGE_REQUESTS") {
  const scope = programScope(user);
  const ps = await db.program.findMany({
    where: scope === "ALL" ? {} : { id: { in: scope } },
    select: { id: true, code: true, name: true, number: true, type: true, currency: true, contractValue: true },
    orderBy: { number: "asc" },
  });
  return ps.flatMap((p) => {
    const role = roleIn(user, p.id);
    return role && canView(role, area) ? [{ ...p, role }] : [];
  });
}

type ContractWithRules = Prisma.AmsContractGetPayload<{ include: { slaPolicies: true; escalation: true } }>;

export function calendarOf(c: ContractWithRules | null | undefined): Calendar {
  return c ? { utcOffsetMin: c.utcOffsetMin, dayStart: c.dayStart, dayEnd: c.dayEnd, workDays: c.workDays, holidays: c.holidays } : DEFAULT_CALENDAR;
}
export function policiesOf(c: ContractWithRules | null | undefined): Policy[] {
  return c?.slaPolicies.length ? c.slaPolicies : DEFAULT_SLA;
}
export function escalationOf(c: ContractWithRules | null | undefined) {
  return c?.escalation.length ? [...c.escalation].sort((a, b) => a.triggerPct - b.triggerPct) : DEFAULT_ESCALATION.map((e) => ({ ...e, contactRole: e.contactRole as Role | null }));
}

export const ticketInclude = {
  program: true, module: true, gap: true, assignee: true, raisedBy: true,
  contract: { include: { slaPolicies: true, escalation: true } },
} satisfies Prisma.TicketInclude;
export type TicketRow = Prisma.TicketGetPayload<{ include: typeof ticketInclude }>;

export function slaOf(t: TicketRow, now = new Date()) {
  return slaState(t, policiesOf(t.contract), calendarOf(t.contract), now);
}

/** A ticket by reference, with the user's role and access. 404 when the user may not see it. */
export async function ticketForUser(ref: string, user: CurrentUser) {
  const t = await db.ticket.findUnique({ where: { ref }, include: ticketInclude });
  if (!t || !canOpenProgram(user, t.programId)) notFound();
  const role = roleIn(user, t.programId);
  const access = ticketAccess(role, user.id, t);
  if (!access.view) notFound();
  return { t, role: role!, access };
}

/** Program contract used for new tickets (the first active one). */
export async function activeContract(programId: string) {
  return db.amsContract.findFirst({ where: { programId, active: true }, include: { slaPolicies: true, escalation: true }, orderBy: { name: "asc" } });
}

/** Hours drawn from a contract's pool in the calendar month of `at`. */
export async function hoursUsedInMonth(contractId: string, at = new Date()) {
  const from = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const to = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  const r = await db.amsHours.aggregate({ where: { contractId, at: { gte: from, lt: to } }, _sum: { hours: true } });
  return r._sum.hours ?? 0;
}

/**
 * Rule for the Requirements module (shared note section 4): a Gap cannot move to SIGNED_OFF while it has an open
 * P1/P2 UAT issue. Returns the blocking ticket references (empty = may sign off).
 */
export async function openBlockingUatIssues(gapId: string): Promise<string[]> {
  const ts = await db.ticket.findMany({
    where: { gapId, type: "UAT_ISSUE", priority: { in: ["P1", "P2"] }, status: { notIn: ["CLOSED"] } },
    select: { ref: true },
  });
  return ts.map((t) => t.ref);
}

/** Program members with a role (for email recipients). Org-wide roles fall back to users with that org role. */
export async function membersWithRole(programId: string, role: Role) {
  const m = await db.membership.findMany({ where: { programId, role, user: { active: true } }, include: { user: true } });
  if (m.length) return m.map((x) => x.user);
  if (["PORTFOLIO_MGR", "CEO", "CFO", "ADMIN"].includes(role)) return db.user.findMany({ where: { orgRole: role, active: true } });
  return [];
}
