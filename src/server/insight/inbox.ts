import "server-only";
// MyPulse inbox: things that need this person. Each provider returns items; other modules add a provider here
// (tickets assigned to me, leave to approve, timesheets to approve, CRs awaiting approval, meeting mentions).
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { ALL_ROLES, canGrant, isCustomer, programScope } from "@/lib/permissions";
import { deciderRole } from "@/server/access/rules";
import { daysBetween } from "@/lib/insight/finance";
import { depTitle } from "@/lib/insight/reports";
import { href } from "@/lib/insight/links";

export type InboxItem = { kind: "Approval" | "Escalation" | "Assigned" | "Due" | "Waiting"; text: string; sub: string; href: string; at?: Date };
type Provider = (u: CurrentUser, today: Date) => Promise<InboxItem[]>;

/** "Selam Bekele" owns a dependency whose owner text mentions "Selam Bekele" or the unique first name "Selam". */
export const ownsText = (u: { name: string }, text: string | null | undefined) => {
  if (!text) return false;
  const t = text.toLowerCase();
  const full = u.name.toLowerCase();
  const first = full.split(" ")[0];
  return t.includes(full) || new RegExp(`(^|[^a-z])${first.replace(/[^a-z]/g, "")}([^a-z]|$)`).test(t);
};

const accessRequests: Provider = async (u) => {
  const pending = await db.accessRequest.findMany({ where: { status: "PENDING" }, include: { program: true }, orderBy: { createdAt: "asc" }, take: 50 });
  return pending
    .filter((r) => { const g = deciderRole(u, r.programId); return g && ALL_ROLES.some((x) => canGrant(g, x, r.side as "ORANE" | "CUSTOMER" | "CONTRACTOR")); })
    .map((r) => ({ kind: "Approval" as const, text: `${r.name} asked for access to ${r.program?.code ?? "a program"}`, sub: `Access request · ${Math.max(0, daysBetween(r.createdAt, new Date()))} days ago`, href: "/admin/access", at: r.createdAt }));
};

const myDependencies: Provider = async (u, today) => {
  const scope = programScope(u);
  const deps = await db.dependency.findMany({ where: { status: "OPEN", ...(scope === "ALL" ? {} : { programId: { in: scope } }) }, include: { program: { select: { code: true } } } });
  return deps
    .filter((d) => ownsText(u, isCustomer(u.orgRole) ? d.customerOwner ?? d.owner : d.internalOwner ?? d.owner) || ownsText(u, d.owner))
    .map((d) => {
      const late = d.neededBy && d.neededBy < today;
      const age = d.raisedOn ? daysBetween(d.raisedOn, today) : 0;
      return { kind: late ? ("Escalation" as const) : ("Waiting" as const), text: `${d.ref ?? ""} ${depTitle(d)}`.trim().slice(0, 110), sub: late ? `Past needed-by (${d.program.code})` : `Open ${age} days · ${d.program.code}`, href: href.dependency(d.program.code, d.id), at: d.raisedOn ?? undefined };
    });
};

export const PROVIDERS: Provider[] = [accessRequests, myDependencies];

export async function inboxFor(u: CurrentUser, today = new Date()) {
  const lists = await Promise.all(PROVIDERS.map((p) => p(u, today).catch(() => [] as InboxItem[])));
  return lists.flat();
}
