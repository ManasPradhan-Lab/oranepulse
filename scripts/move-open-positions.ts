/* Data fix (19 Dec 2026, Manas): take "Open Position" rows out of Resources.
   The EEP sample plan listed its vacancies as people named "Open Position", so they showed in Resources at 100% each.
   A vacancy is not a person. This script turns each one into an open Resource Request (REQ) on the same program
   (HR › Requests, same designation and %, module noted in the reason), then deletes the placeholder Resource and its
   allocation rows. Imports no longer create such rows.

   Placeholder names: "Open Position", "Open", "TBD", "TBA", "Vacant", "To be hired", "New hire" (isPlaceholder()).
   A placeholder that has a login, timesheets or leave requests is NOT touched; it is listed for a person to look at.

   Safe to run more than once: requests are only raised where missing (ensureOpenSeats counts the ones already raised),
   and a second run finds no placeholders left. Nothing else is deleted or reseeded.

   Dry run (default, changes nothing):   npx tsx scripts/move-open-positions.ts
   Apply:                                npx tsx scripts/move-open-positions.ts --apply
   Before --apply, back up the database (pg_dump). --apply also writes what it removed to
   scripts/out/open-positions-<timestamp>.json, and adds one Project Log row per program listing the requests raised. */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { isPlaceholder } from "../src/lib/personSync";
import { ensureOpenSeats, type Seat } from "../src/server/people/openSeats";

const db = new PrismaClient();
const apply = process.argv.includes("--apply");

async function main() {
  const all = await db.resource.findMany({
    select: {
      id: true, name: true, designation: true, userId: true,
      allocations: { select: { programId: true, pct: true, projectRole: true, program: { select: { code: true } }, module: { select: { code: true } } } },
      _count: { select: { timesheets: true, leaveReqs: true, attendance: true } },
    },
  });
  const seats = all.filter((r) => isPlaceholder(r.name));
  const blocked = seats.filter((r) => r.userId || r._count.timesheets || r._count.leaveReqs);
  const move = seats.filter((r) => !blocked.includes(r));

  const byProgram = new Map<string, { code: string; seats: Seat[]; ids: string[] }>();
  for (const r of move)
    for (const a of r.allocations) {
      if (!(a.pct > 0)) continue;
      const g = byProgram.get(a.programId) ?? { code: a.program.code, seats: [], ids: [] };
      g.seats.push({ designation: a.projectRole || r.designation, pct: a.pct, module: a.module?.code ?? null });
      g.ids.push(r.id);
      byProgram.set(a.programId, g);
    }

  console.log(`${seats.length} open-position row(s) in Resources: ${move.length} to move, ${blocked.length} left alone.${apply ? "" : " Dry run: nothing changed (add --apply)."}`);
  for (const r of move)
    console.log(`  ${r.id} "${r.name}" ${r.designation ?? ""} -> ${r.allocations.filter((a) => a.pct > 0).map((a) => `${a.program.code}${a.module ? " " + a.module.code : ""} ${a.pct}%`).join(", ") || "no allocation (just removed)"}`);
  for (const r of blocked)
    console.log(`  LEFT ALONE ${r.id} "${r.name}": ${r.userId ? "has a login " : ""}${r._count.timesheets ? `${r._count.timesheets} timesheet(s) ` : ""}${r._count.leaveReqs ? `${r._count.leaveReqs} leave request(s)` : ""}`);
  if (!apply || !move.length) return;

  const outDir = path.join(__dirname, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `open-positions-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(move, null, 2));
  console.log(`Removed rows saved to ${file}`);

  const raised = await db.$transaction(async (tx) => {
    const out: string[] = [];
    for (const [programId, g] of byProgram) {
      const refs = await ensureOpenSeats(tx, programId, g.seats);
      out.push(...refs);
      await tx.auditLog.create({
        data: {
          action: "OPEN_POSITIONS_MOVED", entity: "Program", entityId: programId, programId, kind: "DELETE",
          summary: `data fix: ${g.seats.length} open position(s) moved from Resources to Resource Requests${refs.length ? ` (${refs.join(", ")})` : ""}`,
          detail: { script: "scripts/move-open-positions.ts", requests: refs, removedResources: g.ids, seats: g.seats },
        },
      });
    }
    // Attendance rows of a placeholder (if any) and its allocations go with it (cascade).
    await tx.resource.deleteMany({ where: { id: { in: move.map((r) => r.id) }, userId: null } });
    return out;
  }, { timeout: 120_000 });
  console.log(`Moved ${move.length} open position(s); raised ${raised.length} Resource Request(s). Run again to confirm: it should report 0 to move.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
