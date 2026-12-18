import "server-only";
import { db } from "@/lib/db";
import { DEFAULT_ESCALATION, type EscRule } from "@/lib/delivery";

/** The program's escalation matrix, or the default one when the program has not set its own. */
export async function escalationRules(programId: string): Promise<EscRule[]> {
  const r = await db.escalationRule.findMany({ where: { programId }, orderBy: { daysLate: "asc" } });
  return r.length ? r.map(({ level, daysLate, notify, enabled }) => ({ level, daysLate, notify, enabled })) : DEFAULT_ESCALATION;
}

/** "Today" for lateness: the program's report date when set (the EEP data is as of its report date), else now. */
export const asOf = (p: { reportDate: Date | null }) => p.reportDate ?? new Date();
