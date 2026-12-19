/* Data fix (19 Dec 2026): close out the open work of programs that were closed before Close Program did it
   (Manas: "When we close the program, all the tasks will be paused or closed"). Rules: src/lib/closeWork.ts.
   For every closed program (or only --program <code or number>): tasks not yet Complete go On Hold (Paused) or Complete
   (Closed) per that program's setting "Open Tasks When The Program Closes" (default Paused), open meeting actions are
   marked done, open dependencies and open tickets are Closed. Nothing is deleted.

   Safe to run more than once: each update only matches a record still open, so a second run reports 0.

   Dry run (default, changes nothing):   npx tsx scripts/close-work-in-closed-programs.ts [--program EEPD]
   Apply:                                npx tsx scripts/close-work-in-closed-programs.ts --apply [--program EEPD]
   Before --apply, back up the database (pg_dump). --apply writes every change with its old status to
   scripts/out/close-work-<timestamp>.json and one PROGRAM_WORK_CLOSED audit row per program. */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { applyCloseWork, CLOSE_TASKS_KEY, closeTasksMode, closeWorkLine, planCloseWork } from "../src/lib/closeWork";

const db = new PrismaClient();
const apply = process.argv.includes("--apply");
const only = (() => { const i = process.argv.indexOf("--program"); return i > 0 ? process.argv[i + 1] : null; })();

async function main() {
  const programs = await db.program.findMany({ where: { closedAt: { not: null } }, select: { id: true, code: true, number: true, name: true }, orderBy: { number: "asc" } });
  const pick = only ? programs.filter((p) => p.code.toUpperCase() === only.toUpperCase() || String(p.number) === only) : programs;
  if (only && !pick.length) { console.log(`No closed program "${only}". Closed programs: ${programs.map((p) => `${p.number} ${p.code}`).join(", ") || "none"}.`); return; }
  console.log(`${pick.length} closed program(s).${apply ? "" : " Dry run: nothing changed (add --apply)."}`);

  const log: unknown[] = [];
  let total = 0;
  for (const p of pick) {
    const row = await db.programSetting.findUnique({ where: { programId_key: { programId: p.id, key: CLOSE_TASKS_KEY } } });
    const mode = closeTasksMode(row?.value);
    const plan = await planCloseWork(db, p.id, mode);
    console.log(`  ${p.number} ${p.code}: ${closeWorkLine(plan)} (tasks: ${mode === "CLOSE" ? "Closed" : "Paused"})`);
    total += plan.changes.length;
    if (!apply || !plan.changes.length) continue;
    const done = await db.$transaction(async (tx) => {
      const r = await applyCloseWork(tx, plan);
      await tx.auditLog.create({
        data: {
          action: "PROGRAM_WORK_CLOSED", entity: "Program", entityId: p.id,
          summary: `data fix: closed out open work of closed program ${p.code}: ${closeWorkLine(r)}`.slice(0, 1000),
          detail: { script: "scripts/close-work-in-closed-programs.ts", mode, counts: r.counts, changes: r.changes },
        },
      });
      return r;
    }, { timeout: 120_000 });
    log.push({ program: p.code, mode, changes: done.changes });
  }
  if (!apply || !log.length) { if (apply) console.log("Nothing open. Nothing changed."); else if (total) console.log("Run with --apply to make these changes."); return; }
  const outDir = path.join(__dirname, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `close-work-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(log, null, 2));
  console.log(`Done. Old statuses saved to ${file}. Run again to confirm: it should report no open work.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
