// Tags (Manas 19 Dec): free labels on tasks and documents. Anyone who can see a task or document can add or remove a tag
// and search by one; Admin manages the list in Masters (rename, retire, order). Pure helpers, no DB.

export const TAG_MAX = 40;
export type TagEntity = "TASK" | "DOCUMENT";
export type TagChip = { id: string; label: string; active: boolean };

/** Trims, squeezes spaces, drops a leading #, caps the length. "  #SAP  FI " → "SAP FI". */
export function cleanTag(s: string): string {
  return s.replace(/\s+/g, " ").trim().replace(/^#+\s*/, "").slice(0, TAG_MAX).trim();
}

/** The match key: "SAP" and "sap" are the same tag. */
export const tagKey = (s: string) => cleanTag(s).toLowerCase();

/** Tags typed in one box: split on commas or semicolons, cleaned, blanks and repeats (any case) dropped. */
export function parseTags(text: string | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (text ?? "").split(/[,;\n]/)) {
    const v = cleanTag(part);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

/** The /tags search link for one tag. */
export const tagHref = (label: string) => `/tags?t=${encodeURIComponent(label)}`;
