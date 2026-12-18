// Calendar invite download for one meeting (permission-checked).
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { meetingRights } from "@/server/meetings/access";
import { toIcs } from "@/server/meetings/recurrence";
import { programM6 } from "@/server/settings/m6";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const m = await db.meeting.findUnique({ where: { id }, include: { attendees: true } });
  if (!m || !meetingRights(user, m).view) return new Response("Not found", { status: 404 });
  const people = await db.user.findMany({ where: { id: { in: m.attendees.map((a) => a.userId) } }, select: { id: true, name: true, email: true } });
  const list = people.map((u) => ({ ...u, optional: !!m.attendees.find((a) => a.userId === u.id)?.optional }));
  return new Response(toIcs(m, list, (await programM6(m.programId)).timeZone), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${m.ref ?? "meeting"}.ics"` },
  });
}
