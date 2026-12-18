import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canView, programScope, roleIn } from "@/lib/permissions";
import { visibleMeetings } from "./queries";

/** Rail data shared by the Meetings pages. */
export async function railData(user: CurrentUser, sp: { day?: string; p?: string; q?: string }) {
  const day = sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? new Date(sp.day + "T00:00:00Z") : new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const scope = programScope(user);
  const programs = (await db.program.findMany({ where: scope === "ALL" ? {} : { id: { in: scope } }, select: { id: true, code: true, name: true, number: true }, orderBy: { number: "asc" } }))
    .filter((p) => { const r = roleIn(user, p.id); return r && canView(r, "MEETINGS"); });
  const meetings = await visibleMeetings(user, { programId: sp.p || undefined, q: sp.q });
  return { day, programs, meetings };
}
