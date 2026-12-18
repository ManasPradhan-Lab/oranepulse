import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { buildTemplate } from "@/server/import/taskTemplate";

/** Download the Pulse task template (signed-in users). */
export async function GET() {
  if (!(await readSession((await cookies()).get(SESSION_COOKIE)?.value))) return new NextResponse("Sign in first", { status: 401 });
  const buf = await buildTemplate();
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Orane-Pulse-Task-Template.xlsx"',
    },
  });
}
