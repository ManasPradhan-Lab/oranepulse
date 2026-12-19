import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { buildTemplate, type MasterPrefill } from "@/server/import/taskTemplate";
import { db } from "@/lib/db";
import { canSeeMoney, roleIn } from "@/lib/permissions";
import { masterRows } from "@/server/import/masterSheets";

/** Download the master template (signed-in users). ?program=CODE adds that program's custom field columns and, for its
 *  members, fills the Program, Streams, Modules, Milestones, Team and Resources sheets with its current setup
 *  (contract value and payment terms only for roles that may see money). */
export async function GET(req: Request) {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) return new NextResponse("Sign in first", { status: 401 });
  const code = new URL(req.url).searchParams.get("program");
  const program = code ? await db.program.findUnique({ where: { code }, select: { id: true, number: true } }) : null;
  const fields = program ? await db.customField.findMany({ where: { programId: program.id }, orderBy: { slot: "asc" }, select: { label: true } }) : [];
  let master: MasterPrefill | undefined;
  const user = program ? await db.user.findUnique({ where: { id: session.uid }, include: { memberships: true } }) : null;
  const role = program && user?.active ? roleIn(user, program.id) : null;
  if (program && role) {
    const money = canSeeMoney(role);
    master = { ...(await masterRows(program.id, { money, team: true })), money };
  }
  const buf = await buildTemplate(fields.map((f) => f.label), master);
  const name = program ? `Orane-Pulse-Master-Template-${program.number}.xlsx` : "Orane-Pulse-Master-Template.xlsx";
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
    },
  });
}
