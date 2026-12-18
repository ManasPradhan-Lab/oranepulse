import "server-only";
import { notFound } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import type { CurrentUser } from "@/lib/auth";
import { canOpenProgram, canView, roleIn } from "@/lib/permissions";
import { crTotals, defaultLimits, type CrFacts, type Limits } from "./change-board";

export const crInclude = {
  program: true, ticket: true, efforts: true,
  approvals: { orderBy: { at: "asc" } }, log: { orderBy: { at: "asc" } },
} satisfies Prisma.ChangeRequestInclude;
export type CrRow = Prisma.ChangeRequestGetPayload<{ include: typeof crInclude }>;

export function totalsOf(c: { efforts: { hours: number; costRate: Prisma.Decimal; billRate: Prisma.Decimal }[]; pricing: string; fixedPrice: Prisma.Decimal | null; billing: string }) {
  return crTotals(c.efforts.map((e) => ({ hours: e.hours, costRate: Number(e.costRate), billRate: Number(e.billRate) })), c.pricing, c.fixedPrice == null ? null : Number(c.fixedPrice), c.billing);
}
/** The program's Change Board approval limits (its own setting, else the defaults for its currency). */
export async function limitsOf(program: { id: string; currency: string }): Promise<Limits & { custom: boolean }> {
  const d = defaultLimits(program.currency);
  const [dm, pgm, cpm, floor] = await Promise.all([
    getSetting(program.id, "ams.crLimitDm"), getSetting(program.id, "ams.crLimitPgm"),
    getSetting(program.id, "ams.crLimitCpm"), getSetting(program.id, "ams.crMarginFloor"),
  ]);
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    dm: n(dm) ?? d.dm, pgm: n(pgm) ?? d.pgm, cpm: n(cpm) ?? d.cpm, marginFloor: n(floor) ?? d.marginFloor,
    custom: [dm, pgm, cpm].some((v) => n(v) != null) || n(floor) !== d.marginFloor,
  };
}

export function factsOf(c: CrRow, limits: Limits): CrFacts {
  const x = totalsOf(c);
  return { stage: c.stage, billing: c.billing, price: x.price, margin: x.margin, limits, estimated: c.pricing === "FIXED" ? !!c.fixedPrice : x.hours > 0 };
}

export async function crForUser(ref: string, user: CurrentUser) {
  const c = await db.changeRequest.findUnique({ where: { ref }, include: crInclude });
  if (!c || !canOpenProgram(user, c.programId)) notFound();
  const role = roleIn(user, c.programId);
  if (!role || !canView(role, "CHANGE_REQUESTS")) notFound();
  return { c, role };
}
