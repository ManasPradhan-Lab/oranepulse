// Task titles built from a type and a description (RICEFW / dev objects: "Interface: Project Master Outbound").
// A blank type must never print as "null:" or "undefined:" (19 Dec: MyPulse showed "null: Project Master Outbound"
// because the seed joined a missing type name into the title). No "server-only": scripts/ uses it too.

const BLANK = /^(null|undefined|none|n\/a)?$/i;

/** True for a value that carries no text: null, undefined, "", or the words null/undefined/none/n/a. */
export const isBlankText = (v: unknown) => v === null || v === undefined || BLANK.test(String(v).trim());

/** "Type: Description", or just the description (else the fallback) when the type is blank. Capped at 200 characters. */
export function objectTitle(typeName: unknown, description: unknown, fallback = "Object"): string {
  const desc = isBlankText(description) ? fallback : String(description).trim();
  const type = isBlankText(typeName) ? "" : String(typeName).trim();
  return (type ? `${type}: ${desc}` : desc).slice(0, 200);
}

const BAD_PREFIX = /^\s*(null|undefined)\s*:\s*/i;

/** The title without a leading "null:" / "undefined:" (repeated ones too), or null when there is nothing to fix
 *  or nothing would be left. Idempotent: cleanTitle(cleanTitle(x) ?? x) === null. */
export function cleanTitle(title: string): string | null {
  let t = title;
  while (BAD_PREFIX.test(t)) t = t.replace(BAD_PREFIX, "");
  t = t.trim();
  return t && t !== title ? t : null;
}
