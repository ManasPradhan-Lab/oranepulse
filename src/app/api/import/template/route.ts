import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { buildTemplate, type MasterPrefill } from "@/server/import/taskTemplate";
import { db } from "@/lib/db";
import { roleIn } from "@/lib/permissions";

/** Download the Pulse task template (signed-in users). ?program=CODE adds that program's custom field columns and,
 *  for its members, fills the Streams, Modules and Milestones sheets with its current setup (no money, no team). */
export async function GET(req: Request) {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) return new NextResponse("Sign in first", { status: 401 });
  const code = new URL(req.url).searchParams.get("program");
  const program = code ? await db.program.findUnique({ where: { code }, select: { id: true, number: true } }) : null;
  const fields = program ? await db.customField.findMany({ where: { programId: program.id }, orderBy: { slot: "asc" }, select: { label: true } }) : [];
  let master: MasterPrefill | undefined;
  const user = program ? await db.user.findUnique({ where: { id: session.uid }, include: { memberships: true } }) : null;
  if (program && user?.active && roleIn(user, program.id)) {
    const streams = await db.stream.findMany({ where: { programId: program.id }, orderBy: { id: "asc" }, include: { modules: { orderBy: { code: "asc" } } } });
    const leads = await db.user.findMany({ where: { id: { in: streams.flatMap((x) => x.modules.map((m) => m.leadId)).filter((x): x is string => !!x) } }, select: { id: true, email: true } });
    const email = new Map(leads.map((l) => [l.id, l.email]));
    const ms = await db.milestone.findMany({ where: { programId: program.id }, orderBy: [{ due: "asc" }, { code: "asc" }], include: { stream: { select: { name: true } } } });
    master = {
      streams: streams.map((x) => ({ name: x.name, weightPct: x.weightPct })),
      modules: streams.flatMap((x) => x.modules.map((m) => ({ stream: x.name, code: m.code, name: m.name, weightPct: m.weightPct, leadEmail: m.leadId ? email.get(m.leadId) ?? null : null }))),
      milestones: ms.map((m) => ({ code: m.code, name: m.name, stream: m.stream?.name ?? null, due: m.due, weightPct: m.weightPct })),
    };
  }
  const buf = await buildTemplate(fields.map((f) => f.label), master);
  const name = program ? `Orane-Pulse-Template-${program.number}.xlsx` : "Orane-Pulse-Task-Template.xlsx";
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
    },
  });
}
