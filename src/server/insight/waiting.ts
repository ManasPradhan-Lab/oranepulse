import "server-only";
// "Waiting On You" for customers: open dependencies on the customer side and customer-owned tasks that are due or late.
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { programScope } from "@/lib/permissions";
import { daysBetween } from "@/lib/insight/finance";
import { ownsText } from "./inbox";

export async function waitingOnCustomer(user: CurrentUser, today = new Date(), onlyMine = false) {
  const scope = programScope(user);
  const prog = scope === "ALL" ? {} : { programId: { in: scope } };
  const deps = await db.dependency.findMany({ where: { status: "OPEN", ownerSide: "CUSTOMER", ...prog }, include: { program: { select: { code: true } } }, orderBy: { raisedOn: "asc" } });
  const week = new Date(today.getTime() + 7 * 864e5);
  const tasks = await db.task.findMany({
    where: { kind: "TASK", side: "CUSTOMER", status: { not: "COMPLETE" }, plannedEnd: { lte: week }, module: { stream: scope === "ALL" ? {} : { programId: { in: scope } } } },
    include: { module: { include: { stream: { include: { program: { select: { code: true } } } } } } }, orderBy: { plannedEnd: "asc" }, take: 200,
  });
  const D = deps.filter((d) => !onlyMine || ownsText(user, d.customerOwner ?? d.owner)).map((d) => ({ ...d, age: d.raisedOn ? daysBetween(d.raisedOn, today) : 0, late: !!(d.neededBy && d.neededBy < today) }));
  const T = tasks.filter((t) => !onlyMine || t.ownerId === user.id || ownsText(user, t.ownerName)).map((t) => ({ ...t, late: !!(t.plannedEnd && t.plannedEnd < today) }));
  return { deps: D, tasks: T };
}
