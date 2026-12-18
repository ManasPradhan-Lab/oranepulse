import "server-only";
// Ask Pulse answering. With a key: the chosen model gets ONLY the permitted, retrieved records and must cite each
// fact as [REF]; citations outside that set are removed. Without a key: a short rule-based summary ("Simulated").
import type { Doc, Intent } from "./rank";
import { checkCitations } from "./rank";
import type { Provider } from "./settings";

const SYSTEM = `You are Ask Pulse, the assistant inside Orane Pulse (a delivery hub for SAP and digital programmes).
Answer ONLY from the records given. Cite every fact with the record's reference in square brackets, e.g. [2001-TSK-0042].
If the records do not answer the question, say "Not found in the records you can see." Never guess.
Be brief: 2-6 sentences or short bullets. Use Title Case for labels and capitals for abbreviations (CPM, SLA, CR, FRD, UAT).`;

export function recordsBlock(docs: Doc[]) {
  return docs.map((d) => `[${d.ref}] ${d.type} · ${d.program ?? ""} · ${d.title} · ${d.text}`).join("\n");
}

async function callModel(provider: Provider, model: string, key: string, question: string, docs: Doc[]) {
  const user = `Records:\n${recordsBlock(docs)}\n\nQuestion: ${question}`;
  const signal = AbortSignal.timeout(30_000);
  if (provider === "claude") {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal,
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 800, system: SYSTEM, messages: [{ role: "user", content: user }] }),
    });
    if (!r.ok) throw new Error(`Claude ${r.status}`);
    const j = (await r.json()) as { content: { type: string; text?: string }[] };
    return j.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  }
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST", signal,
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 800 } }),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
}

/** Rule-based answer used when no key is set (and as the fallback if the provider fails). */
export function simulated(q: string, docs: Doc[], it: Intent): string {
  if (!docs.length) return "Not found in the records you can see. Try other words or a reference such as TSK-42.";
  const lead: Record<Exclude<Intent, null>, string> = {
    LATE: "These open items are past their dates and most likely drive the delay:",
    BLOCKED: "These are waiting on someone (open dependencies first):",
    RISK: "Open risks that match:",
    DUE_SOON: "Due in the next 7 days:",
    MEETING: "Meetings and actions that match:",
  };
  const top = docs.slice(0, 6).map((d) => `• [${d.ref}] ${d.title} (${d.type}${d.program ? `, ${d.program}` : ""}): ${d.text.slice(0, 140)}`);
  return `${it ? lead[it] : `Best matches for "${q.slice(0, 80)}":`}\n${top.join("\n")}`;
}

export async function answer(o: { provider: Provider; model: string; key: string | null; q: string; docs: Doc[]; intent: Intent }) {
  const allowed = o.docs.map((d) => d.ref);
  if (o.key && o.docs.length) {
    try {
      const raw = await callModel(o.provider, o.model, o.key, o.q, o.docs);
      const c = checkCitations(raw, allowed);
      return { text: c.text, cited: c.cited, simulated: false, error: null as string | null };
    } catch (e) {
      const c = checkCitations(simulated(o.q, o.docs, o.intent), allowed);
      return { text: c.text, cited: c.cited, simulated: true, error: e instanceof Error ? e.message : "provider failed" };
    }
  }
  const c = checkCitations(simulated(o.q, o.docs, o.intent), allowed);
  return { text: c.text, cited: c.cited, simulated: true, error: null };
}
