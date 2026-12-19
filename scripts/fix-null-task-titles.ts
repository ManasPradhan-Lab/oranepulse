/* Data fix (19 Dec 2026): strip a leading "null:" / "undefined:" from task titles.
   The EEP seed joined a missing RICEFW type name into dev-object titles ("null: Project Master Outbound"), and
   programs cloned from it copied those titles. The seed and the EEP import no longer write such titles.

   Safe to run more than once: a second run finds nothing to change. It only touches Task.title, and only titles that
   start with "null:" or "undefined:". Nothing is deleted or reseeded.

   Dry run (default, changes nothing):   npx tsx scripts/fix-null-task-titles.ts
   Apply:                                npx tsx scripts/fix-null-task-titles.ts --apply
   Before --apply, back up the database (pg_dump). --apply also writes the old titles to
   scripts/out/null-task-titles-<timestamp>.json, and adds one Project Log row per program with every change. */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { cleanTitle } from "../src/lib/taskTitle";

const db = new PrismaClient();
const apply = process.argv.includes("--apply");

async function main() {
  const rows = await db.task.findMany({
    where: { OR: [{ title: { startsWith: "null", mode: "insensitive" } }, { title: { startsWith: "undefined", mode: "insensitive" } }] },
    select: { id: true, ref: true, title: true, module: { select: { stream: { select: { programId: true } } } } },
  });
  const fixes = rows.flatMap((t) => {
    const to = cleanTitle(t.title);
    return to ? [{ id: t.id, ref: t.ref, programId: t.module.stream.programId, from: t.title, to }] : [];
  });
  const byProgram = new Map<string, typeof fixes>();
  for (const f of fixes) byProgram.set(f.programId, [...(byProgram.get(f.programId) ?? []), f]);

  console.log(`${fixes.length} task title(s) to fix in ${byProgram.size} program(s).${apply ? "" : " Dry run: nothing changed (add --apply)."}`);
  for (const f of fixes.slice(0, 50)) console.log(`  ${f.ref ?? f.id}: "${f.from}" -> "${f.to}"`);
  if (fixes.length > 50) console.log(`  ... and ${fixes.length - 50} more`);
  if (!apply || !fixes.length) return;

  const outDir = path.join(__dirname, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `null-task-titles-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(fixes, null, 2));
  console.log(`Old titles saved to ${file}`);

  await db.$transaction(async (tx) => {
    for (const f of fixes) {
      // Only if the title is still the one we read, so a concurrent edit is never overwritten.
      await tx.task.updateMany({ where: { id: f.id, title: f.from }, data: { title: f.to } });
    }
    for (const [programId, list] of byProgram) {
      await tx.auditLog.create({
        data: {
          action: "TASK_TITLES_UPDATED", entity: "Task", programId, kind: "UPDATE",
          summary: `data fix: removed "null:" from ${list.length} task title(s)`,
          detail: { script: "scripts/fix-null-task-titles.ts", changes: list.map(({ id, ref, from, to }) => ({ id, ref, from, to })) },
        },
      });
    }
  }, { timeout: 120_000 });
  console.log(`Fixed ${fixes.length} task title(s). Run again to confirm: it should report 0.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
