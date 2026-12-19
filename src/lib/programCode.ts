// Program short codes (Manas 19 Dec): new or changed codes are at most 4 characters.
// Codes made before this rule (FMCG-S4, EEP-AMS) keep working until someone changes them.
import type { Prisma } from "@prisma/client";

export const CODE_MAX = 4;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,3}$/;

export const normCode = (raw: unknown) => String(raw ?? "").trim().toUpperCase();

/** Why a typed code can't be used as a new code, or null when its format is fine. */
export function codeFormatError(code: string): string | null {
  if (!code) return "Enter a short code.";
  if (code.length > CODE_MAX) return `Short code: at most ${CODE_MAX} characters, e.g. EEP or EEPD.`;
  if (!CODE_RE.test(code)) return `Short code: 2-${CODE_MAX} letters or digits, e.g. EEP or EEPD.`;
  return null;
}

/** Suggests a free code of at most 4 characters based on `base`: EEP → EEP2, EEP3 … */
export function suggestCode(base: string, taken: Set<string>): string {
  const stem = base.replace(/[^A-Z0-9]/g, "").slice(0, CODE_MAX - 1) || "P";
  for (let i = 2; i < 10; i++) if (!taken.has(`${stem}${i}`)) return `${stem}${i}`;
  const short = stem.slice(0, 2);
  for (let i = 10; i < 100; i++) if (!taken.has(`${short}${i}`)) return `${short}${i}`;
  return "";
}

/** A program id that is not taken. Ids came from the code (PG-EEP), so after a rename (EEP → EEPD)
 *  a new program called EEP must not reuse PG-EEP, which the renamed program still has. */
export async function freshProgramId(tx: Prisma.TransactionClient, code: string): Promise<string> {
  const base = `PG-${code}`;
  const used = new Set((await tx.program.findMany({ where: { id: { startsWith: base } }, select: { id: true } })).map((p) => p.id));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}
