import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canImportPlan, canSeeMoney, roleIn } from "@/lib/permissions";
import { buildProgramExport } from "@/server/import/programExport";

/** Download Whole Programme (Import Plan page): every task plus master data, re-uploadable. Same rights as importing. */
export async function GET(req: Request) {
  const user = await requireUser();
  const code = new URL(req.url).searchParams.get("program") ?? "";
  const program = await db.program.findUnique({ where: { code }, select: { id: true, code: true } });
  const role = program ? roleIn(user, program.id) : null;
  if (!program || !role || !canImportPlan(role)) return new NextResponse("Only Program, Delivery or Portfolio Managers and Admin can download the whole programme.", { status: 403 });
  const out = await buildProgramExport(program.id, { money: canSeeMoney(role), by: user.name });
  await audit("PROGRAM_DOWNLOADED", { userId: user.id, entity: "Program", entityId: program.id, programId: program.id, detail: { rows: out.rows } });
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(new Uint8Array(out.buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Orane-Pulse-${out.number}-Whole-Programme-${stamp}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
