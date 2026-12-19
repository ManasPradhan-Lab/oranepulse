// Matches typed or pasted text to a document of the program (Gap Source Document, Manas 19 Dec): by file name (with or
// without its extension), title or reference, case-insensitive; else the one document whose name starts with the text
// (Excel often holds a shortened file name). Shared by the Gap grid (browser) and its save (server).
export type DocPick = { id: string; ref: string | null; title: string; file: string | null };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const noExt = (s: string) => s.replace(/\.[a-z0-9]{1,5}$/i, "");

export function matchDoc(text: string | undefined | null, docs: DocPick[]): DocPick | null {
  const q = norm(text ?? "");
  if (!q) return null;
  const keys = (d: DocPick) => [d.file, d.file && noExt(d.file), d.title, d.ref, d.ref && `${d.ref} · ${d.title}`].filter(Boolean).map((k) => norm(k!));
  const exact = docs.filter((d) => keys(d).includes(q) || keys(d).includes(noExt(q)));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const pre = docs.filter((d) => keys(d).some((k) => k.startsWith(noExt(q))));
  return pre.length === 1 ? pre[0] : null;
}

/** What the grid shows for a document: its file name, else its title. */
export const docName = (d: DocPick) => d.file ?? d.title;
