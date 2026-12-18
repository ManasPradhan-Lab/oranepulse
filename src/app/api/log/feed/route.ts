// Live Project Log feed for the status bar: plain-text lines from the programs whose log this user may see,
// each program limited to its own feed window (setting log.feedDays, default 7 days).
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { logLine, logPrograms, projectLog } from "@/lib/projectLog";
import { getSetting } from "@/lib/settings";

export async function GET() {
  const user = await requireUser();
  const ids = await logPrograms(user);
  if (!ids.length) return NextResponse.json({ allowed: false, items: [] });
  const days = await Promise.all(ids.map((id) => getSetting(id, "log.feedDays")));
  const since = new Date(Date.now() - Math.max(...days.map((d) => d ?? 7)) * 864e5);
  const rows = await projectLog(ids, { since, take: 300 });
  const dayOf = new Map(ids.map((id, i) => [id, days[i] ?? 7]));
  const items = rows
    .filter((r) => +r.at >= Date.now() - (dayOf.get(r.programId!) ?? 7) * 864e5)
    .map((r) => ({ id: r.id, at: r.at.toISOString(), kind: r.kind, text: logLine(r) }));
  return NextResponse.json({ allowed: true, items }, { headers: { "Cache-Control": "no-store" } });
}
