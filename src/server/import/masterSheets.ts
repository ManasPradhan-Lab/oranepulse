import "server-only";
// The master template's setup sheets (Program, Streams, Modules, Milestones, Team, Resources): one definition for the
// template download, the whole-programme export and the import, with the same columns as the Setup grids
// (src/lib/setupColumns.ts). Manas 19 Dec: "set up everything in one go in Excel and upload it".
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/permissions";
import { GM_LEVEL, gmLevelOf } from "@/lib/people";
import { getSetting } from "@/lib/settings";
import { ONE_TIME_WORDS, PAYMENT_WORDS, type Val } from "./masterSheetDefs";

/** Current setup of a program as rows keyed by header (for the template and the whole-programme export). */
export async function masterRows(programId: string, opts: { money: boolean; team?: boolean }) {
  const p = await db.program.findUniqueOrThrow({ where: { id: programId }, include: { customer: true } });
  const fin = await db.programFinance.findUnique({ where: { programId } });
  const streams = await db.stream.findMany({ where: { programId }, orderBy: { id: "asc" }, include: { modules: { orderBy: { code: "asc" }, include: { parent: { select: { code: true } } } } } });
  const leadIds = streams.flatMap((x) => x.modules.map((m) => m.leadId)).filter((x): x is string => !!x);
  const email = new Map((await db.user.findMany({ where: { id: { in: leadIds } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  const ms = await db.milestone.findMany({ where: { programId }, orderBy: [{ code: "asc" }, { streamId: "asc" }], include: { stream: { select: { name: true } }, module: { select: { code: true } } } });
  const program: Record<string, Val> = {
    name: p.name, customer: p.customer?.name ?? null, start: p.start, end: p.end, currency: p.currency,
    ...(opts.money ? {
      contractValue: p.contractValue == null ? null : Number(p.contractValue), budgetCost: fin?.budgetCost == null ? null : Number(fin.budgetCost), targetMarginPct: fin?.targetMarginPct ?? null,
      "finance.paymentModel": PAYMENT_WORDS[await getSetting(programId, "finance.paymentModel")] ?? null,
      "finance.advancePct": await getSetting(programId, "finance.advancePct"), "finance.retentionPct": await getSetting(programId, "finance.retentionPct"),
      "finance.paymentTermsDays": await getSetting(programId, "finance.paymentTermsDays"),
      "finance.oneTimeOn": ONE_TIME_WORDS[await getSetting(programId, "finance.oneTimeOn")] ?? null,
      "finance.oneTimeDate": (await getSetting(programId, "finance.oneTimeDate")) ? new Date(`${await getSetting(programId, "finance.oneTimeDate")}T00:00:00Z`) : null,
    } : {}),
  };
  const team = opts.team ? await db.membership.findMany({ where: { programId, user: { active: true } }, include: { user: { select: { email: true, name: true } } }, orderBy: { user: { name: "asc" } } }) : [];
  const alloc = await db.allocation.findMany({ where: { programId }, include: { resource: true } });
  const modCode = new Map(streams.flatMap((x) => x.modules.map((m) => [m.id, m.code] as const)));
  return {
    program,
    Streams: streams.map((x) => ({ id: x.id, name: x.name, weight: x.weightPct || null, description: x.description ?? null })),
    Modules: streams.flatMap((x) => x.modules.map((m) => ({ id: m.id, stream: x.name, code: m.code, name: m.name, parent: m.parent?.code ?? null, lead: m.leadId ? email.get(m.leadId) ?? null : null, weight: m.weightPct || null }))),
    Milestones: ms.map((m) => ({ id: m.id, ref: m.ref, code: m.code, name: m.name, stream: m.stream?.name ?? null, module: m.module?.code ?? null, start: m.start, end: m.due, value: opts.money && m.value != null ? Number(m.value) : null, weight: m.weightPct })),
    Team: team.map((m) => ({ "Email *": m.user.email, "Role *": ROLE_LABEL[m.role], Name: m.user.name })),
    Resources: alloc.map((a) => ({
      "Name *": a.resource.name, Email: a.resource.email, "Employee ID": a.resource.employeeId, Phone: a.resource.phone, Designation: a.resource.designation, Type: a.resource.resourceType,
      Location: a.resource.location, "Joined On": a.resource.joinedOn, "Weekly Hours": a.resource.weeklyHours, "Module Code": a.moduleId ? modCode.get(a.moduleId) ?? null : null, "Allocation %": a.pct, "General Management": gmLevelOf(a.resource) ? GM_LEVEL[gmLevelOf(a.resource)!].short : null,
    })),
  };
}
export type MasterData = Awaited<ReturnType<typeof masterRows>>;
