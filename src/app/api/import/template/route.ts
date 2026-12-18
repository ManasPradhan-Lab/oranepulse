import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { buildTemplate } from "@/server/import/taskTemplate";
import { db } from "@/lib/db";

/** Download the Pulse task template (signed-in users). ?program=CODE adds that program's custom field columns. */
export async function GET(req: Request) {
  if (!(await readSession((await cookies()).get(SESSION_COOKIE)?.value))) return new NextResponse("Sign in first", { status: 401 });
  const code = new URL(req.url).searchParams.get("program");
  const fields = code ? await db.customField.findMany({ where: { program: { code } }, orderBy: { slot: "asc" }, select: { label: true } }) : [];
  const buf = await buildTemplate(fields.map((f) => f.label));
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Orane-Pulse-Task-Template.xlsx"',
    },
  });
}
