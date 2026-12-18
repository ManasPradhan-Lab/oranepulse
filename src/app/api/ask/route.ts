// POST /api/ask {q}: Ask Pulse. The browser never holds a provider key; this route retrieves permitted records,
// calls the configured model server-side, checks citations and logs the question (Admin > AI Assistant).
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isCustomer } from "@/lib/permissions";
import { apiKey, getAiSettings } from "@/server/ask/settings";
import { retrieve } from "@/server/ask/retrieve";
import { answer } from "@/server/ask/answer";

const Body = z.object({ q: z.string().trim().min(2).max(500) });

export async function POST(req: Request) {
  const t0 = Date.now();
  const user = await requireUser();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Ask a question (2 to 500 characters)." }, { status: 400 });
  const s = await getAiSettings();
  if (isCustomer(user.orgRole) && !s.customersCanAsk) return Response.json({ error: "Ask Pulse is not turned on for customer users." }, { status: 403 });
  const since = new Date(); since.setUTCHours(0, 0, 0, 0);
  if ((await db.askLog.count({ where: { userId: user.id, createdAt: { gte: since } } })) >= s.maxPerDay)
    return Response.json({ error: `You have used today's ${s.maxPerDay} questions. Ask again tomorrow.` }, { status: 429 });

  const q = p.data.q;
  const r = await retrieve(user, q, s.types, s.recordsPerAnswer);
  const key = apiKey(s, s.provider);
  const a = await answer({ provider: s.provider, model: s.model, key, q, docs: r.docs, intent: r.intent });
  const sources = r.docs.filter((d) => a.cited.includes(d.ref.toUpperCase())).concat(r.docs.filter((d) => !a.cited.includes(d.ref.toUpperCase()))).map((d) => ({ ref: d.ref, type: d.type, title: d.title, url: d.url, cited: a.cited.includes(d.ref.toUpperCase()) }));
  await db.askLog.create({ data: { userId: user.id, question: q, provider: a.simulated ? "simulated" : s.provider, model: a.simulated ? null : s.model, refs: a.cited, hidden: r.hidden, ms: Date.now() - t0, ok: !a.error } });
  return Response.json({ answer: a.text, sources, searched: r.searched, hidden: r.hidden, simulated: a.simulated, provider: s.provider, model: s.model, note: a.error ? "The AI provider did not answer, so this is the built-in summary." : null });
}
