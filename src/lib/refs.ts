// Reference numbering: <program number>-<CODE>-<seq>, e.g. 2001-TSK-0042. Never resets.
import { db } from "./db";

export const REF_CODES = ["TSK", "INC", "SR", "UAT", "CR", "DEP", "MS", "MTG", "DOC", "RSK", "REQ", "TS"] as const;
export type RefCode = (typeof REF_CODES)[number];

export async function nextRef(programId: string, code: RefCode) {
  return db.$transaction(async (tx) => {
    const p = await tx.program.findUniqueOrThrow({ where: { id: programId }, select: { number: true } });
    const s = await tx.sequence.upsert({
      where: { programId_code: { programId, code } },
      update: { next: { increment: 1 } },
      create: { programId, code, next: 2 },
    });
    const n = s.next - 1;
    return `${p.number}-${code}-${String(n).padStart(4, "0")}`;
  });
}
