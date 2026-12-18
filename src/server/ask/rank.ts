// Ask Pulse retrieval helpers: tokenising, intent detection, keyword ranking (BM25-style) and cited-ref checking.
// Pure, unit-tested. Vector search (pgvector + embeddings) is the next step; see notes "Ask Pulse".

export type Doc = { ref: string; type: string; title: string; text: string; url: string; program?: string; boost?: number };

const STOP = new Set("a an and are as at be by for from has have how i in is it its me my of on or our show tell that the this to was what when where which who why will with whats list give all any do does about".split(" "));
const SYN: Record<string, string[]> = {
  late: ["overdue", "delay", "delayed", "behind", "slip", "slipped"], blocked: ["waiting", "blocker", "dependency", "dependencies", "stuck"],
  risk: ["risks", "issue", "issues"], meeting: ["meetings", "minutes", "action", "actions"], requirement: ["gap", "gaps", "frd"],
};

export function tokens(q: string): string[] {
  const raw = q.toLowerCase().replace(/[^\p{L}\p{N}\-\s/]/gu, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));
  const out = new Set(raw);
  for (const t of raw) for (const [k, v] of Object.entries(SYN)) if (t === k || v.includes(t)) { out.add(k); v.forEach((x) => out.add(x)); }
  return [...out];
}

export type Intent = "LATE" | "BLOCKED" | "RISK" | "DUE_SOON" | "MEETING" | null;
export function intent(q: string): Intent {
  const s = q.toLowerCase();
  if (/\b(late|overdue|delay|delayed|behind|slip|past due)\b/.test(s)) return "LATE";
  if (/\b(blocked|waiting|blocker|dependenc|stuck|on the customer)\w*/.test(s)) return "BLOCKED";
  if (/\brisks?\b/.test(s)) return "RISK";
  if (/\b(due|this week|next week|upcoming)\b/.test(s)) return "DUE_SOON";
  if (/\b(meeting|minutes|actions?)\b/.test(s)) return "MEETING";
  return null;
}

/** Reference codes typed in the question (2001-TSK-0042, TSK-42, FG-PS-001). */
export const refsIn = (q: string) => [...q.toUpperCase().matchAll(/\b(?:\d{4}-)?[A-Z]{2,3}-[A-Z0-9-]*\d+\b/g)].map((m) => m[0]);

/** "TSK-42" matches "2001-TSK-0042"; a typed project number must match too. */
export function sameRef(full: string, typed: string) {
  const a = full.toUpperCase(), b = typed.toUpperCase();
  if (a === b) return true;
  const ma = a.match(/^(?:(\d{4})-)?(.+?)-(\d+)$/), mb = b.match(/^(?:(\d{4})-)?(.+?)-(\d+)$/);
  return !!ma && !!mb && ma[2] === mb[2] && Number(ma[3]) === Number(mb[3]) && (!mb[1] || mb[1] === ma[1]);
}

export function rank(docs: Doc[], q: string, limit: number): Doc[] {
  const ts = tokens(q);
  const refs = refsIn(q);
  const N = docs.length || 1;
  const df = new Map(ts.map((t) => [t, docs.filter((d) => (d.title + " " + d.text).toLowerCase().includes(t)).length]));
  const avg = docs.reduce((s, d) => s + d.title.length + d.text.length, 0) / N || 1;
  const score = (d: Doc) => {
    const body = (d.title + " " + d.title + " " + d.text).toLowerCase();
    const len = d.title.length + d.text.length;
    let s = d.boost ?? 0;
    for (const t of ts) {
      const tf = body.split(t).length - 1;
      if (!tf) continue;
      const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      s += idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (len / avg))));
    }
    if (refs.some((r) => sameRef(d.ref, r))) s += 50;
    return s;
  };
  return docs.map((d) => ({ d, s: score(d) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.d);
}

/** Keeps only [REF] citations that are in the retrieved set; returns the cleaned answer and the refs cited. */
export function checkCitations(answer: string, allowed: string[]) {
  const ok = new Set(allowed.map((r) => r.toUpperCase()));
  const cited: string[] = [];
  const text = answer.replace(/\[([^\]]{3,40})\]/g, (m, r: string) => {
    const k = r.trim().toUpperCase();
    if (ok.has(k)) { if (!cited.includes(k)) cited.push(k); return `[${k}]`; }
    return "";
  });
  return { text: text.replace(/[ \t]{2,}/g, " ").trim(), cited };
}
