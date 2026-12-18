// Reference numbering (FINAL per Manas, 18 Dec): <PROJECTNO>-<CODE>-<SEQ>, e.g. 2001-TSK-0042.
// - Project number: 4 digits; first digit = engagement type (ProjectType table).
// - Sequences run per program and code, never reset, never reused.
// - Milestones are not sequenced: 2001-MS-<STREAM>-M1.
// - Org-wide records (JD-001, CAND-0001) have no project number.
import type { Prisma, PrismaClient } from "@prisma/client";

/** Sequence width per code (shared design note, "Reference numbering"). */
export const REF_WIDTH = {
  TSK: 4, INC: 4, SR: 4, UAT: 4, CR: 3, DEP: 3, MTG: 4, DOC: 4, RSK: 3, REQ: 3, TS: 4,
  DEC: 3, // open items and decisions (M2)
} as const;
export type RefCode = keyof typeof REF_WIDTH;
export const REF_CODES = Object.keys(REF_WIDTH) as RefCode[];

/** Default engagement types; names are editable (ProjectType). */
export const PROJECT_TYPES: Record<number, string> = {
  1: "Product Development",
  2: "Digital Transformation",
  3: "AMS",
  4: "Internal",
};

export function formatRef(projectNo: number, code: RefCode, n: number) {
  return `${projectNo}-${code}-${String(n).padStart(REF_WIDTH[code], "0")}`;
}

export function milestoneRef(projectNo: number, streamKey: string | null, msCode: string) {
  return streamKey ? `${projectNo}-MS-${streamKey}-${msCode}` : `${projectNo}-MS-${msCode}`;
}

/** Parses "2001-TSK-0042" (or partial "TSK-42", "CR-18") for Ctrl K lookups. */
export function parseRef(q: string): { projectNo?: number; code: RefCode; n: number } | null {
  const m = q.trim().toUpperCase().match(/^(?:(\d{4})-)?([A-Z]{2,3})-(\d{1,6})$/);
  if (!m || !(m[2] in REF_WIDTH)) return null;
  return { projectNo: m[1] ? Number(m[1]) : undefined, code: m[2] as RefCode, n: Number(m[3]) };
}

/** Next free project number for an engagement type digit, e.g. 2 -> 2003 when 2001 and 2002 exist. */
export function nextProjectNumber(digit: number, taken: number[]) {
  if (digit < 1 || digit > 9) throw new Error("Engagement type digit must be 1-9");
  const inType = taken.filter((n) => Math.floor(n / 1000) === digit);
  const n = inType.length ? Math.max(...inType) + 1 : digit * 1000 + 1;
  if (Math.floor(n / 1000) !== digit) throw new Error(`No project numbers left for type ${digit}`);
  return n;
}

type Tx = Prisma.TransactionClient | PrismaClient;

/**
 * Takes the next reference for a program inside the caller's transaction, so the record and its number commit together.
 * The upsert's increment is a single row update, so concurrent callers get distinct numbers.
 */
export async function nextRef(tx: Tx, programId: string, code: RefCode) {
  const p = await tx.program.findUniqueOrThrow({ where: { id: programId }, select: { number: true } });
  const s = await tx.sequence.upsert({
    where: { programId_code: { programId, code } },
    update: { next: { increment: 1 } },
    create: { programId, code, next: 2 },
  });
  return formatRef(p.number, code, s.next - 1);
}

/** Takes `count` consecutive references at once (bulk import). Returns the first number; the block is first..first+count-1. */
export async function reserveRefs(tx: Tx, programId: string, code: RefCode, count: number) {
  if (count <= 0) return 0;
  const s = await tx.sequence.upsert({
    where: { programId_code: { programId, code } },
    update: { next: { increment: count } },
    create: { programId, code, next: count + 1 },
  });
  return s.next - count;
}
