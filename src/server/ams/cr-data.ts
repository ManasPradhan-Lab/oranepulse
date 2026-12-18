import "server-only";
import { notFound } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canOpenProgram, canView, roleIn } from "@/lib/permissions";
import { crTotals, type CrFacts } from "./change-board";

export const crInclude = {
  program: true, ticket: true, efforts: true,
  approvals: { orderBy: { at: "asc" } }, log: { orderBy: { at: "asc" } },
} satisfies Prisma.ChangeRequestInclude;
export type CrRow = Prisma.ChangeRequestGetPayload<{ include: typeof crInclude }>;

export function totalsOf(c: { efforts: { hours: number; costRate: Prisma.Decimal; billRate: Prisma.Decimal }[]; pricing: string; fixedPrice: Prisma.Decimal | null; billing: string }) {
  return crTotals(c.efforts.map((e) => ({ hours: e.hours, costRate: Number(e.costRate), billRate: Number(e.billRate) })), c.pricing, c.fixedPrice == null ? null : Number(c.fixedPrice), c.billing);
}
export function factsOf(c: CrRow): CrFacts {
  const x = totalsOf(c);
  return { stage: c.stage, billing: c.billing, price: x.price, margin: x.margin, currency: c.program.currency, estimated: c.pricing === "FIXED" ? !!c.fixedPrice : x.hours > 0 };
}

export async function crForUser(ref: string, user: CurrentUser) {
  const c = await db.changeRequest.findUnique({ where: { ref }, include: crInclude });
  if (!c || !canOpenProgram(user, c.programId)) notFound();
  const role = roleIn(user, c.programId);
  if (!role || !canView(role, "CHANGE_REQUESTS")) notFound();
  return { c, role };
}
