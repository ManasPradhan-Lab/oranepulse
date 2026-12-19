import "server-only";
// Reads an uploaded workbook into an ImportJob in PREVIEW (nothing saved yet). Shared by Import Plan and New Program
// (create from the master template). Callers check the user's rights first.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { loadWorkbook } from "./xlsx";
import { parseEepWorkbook, summarize, type ParsedProgram } from "./eepWorkbook";
import { parseTaskTemplate } from "./taskTemplate";
import { prepareTemplateImport } from "./changes";

const MAX_BYTES = 25 * 1024 * 1024;

export async function startImport(program: { id: string; code: string }, userId: string, file: unknown, kind: "EEP_WORKBOOK" | "TASK_TEMPLATE"): Promise<{ jobId: string } | { error: string }> {
  if (!(file instanceof File) || !file.size) return { error: "Choose an .xlsx file." };
  if (file.size > MAX_BYTES) return { error: "The file is over 25 MB." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Only .xlsx files can be imported. In Excel use File > Save As > Excel Workbook." };
  let parsed: ParsedProgram;
  try {
    const wb = await loadWorkbook(await file.arrayBuffer());
    parsed = kind === "TASK_TEMPLATE" ? parseTaskTemplate(wb, file.name) : parseEepWorkbook(wb, file.name);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The file could not be read." };
  }
  // Template / whole-programme files: check every Pulse ID against this program and list the changes for the preview.
  if (kind === "TASK_TEMPLATE") await prepareTemplateImport(program.id, parsed);
  const job = await db.importJob.create({
    data: {
      programId: program.id, kind, fileName: file.name.slice(0, 200), summary: summarize(parsed), issues: parsed.issues,
      parsed: parsed as unknown as Prisma.InputJsonValue, createdById: userId,
    },
  });
  await audit("IMPORT_UPLOADED", { userId, entity: "ImportJob", entityId: job.id, detail: { program: program.code, kind, file: file.name } });
  return { jobId: job.id };
}
