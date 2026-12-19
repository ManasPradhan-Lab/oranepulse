"use server";
// Upload -> preview -> confirm for plan imports (EEP workbook or the Pulse task template).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma, Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canGrant, canImportPlan, isCustomer, roleIn, ROLE_LABEL } from "@/lib/permissions";
import { loadWorkbook } from "./xlsx";
import { parseEepWorkbook, summarize, type ParsedProgram } from "./eepWorkbook";
import { parseTaskTemplate } from "./taskTemplate";
import { writeProgram } from "./writeProgram";
import { prepareTemplateImport } from "./changes";
import { roleFromText } from "./diff";

const MAX_BYTES = 25 * 1024 * 1024;

async function programFor(code: string) {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) throw new Error("Program not found");
  const role = roleIn(user, program.id);
  if (!role || !canImportPlan(role)) throw new Error("Only Program, Delivery or Portfolio Managers and Admin can import a plan.");
  return { user, program };
}

export async function uploadImport(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await programFor(code);
  const back = (e: string): never => redirect(`/programs/${encodeURIComponent(code)}/import?e=${encodeURIComponent(e)}`);
  const file = form.get("file");
  const kind = form.get("kind") === "TASK_TEMPLATE" ? "TASK_TEMPLATE" : "EEP_WORKBOOK";
  if (!(file instanceof File) || !file.size) return back("Choose an .xlsx file.");
  if (file.size > MAX_BYTES) return back("The file is over 25 MB.");
  if (!/\.xlsx$/i.test(file.name)) return back("Only .xlsx files can be imported. In Excel use File > Save As > Excel Workbook.");
  let parsed: ParsedProgram;
  try {
    const wb = await loadWorkbook(await file.arrayBuffer());
    parsed = kind === "TASK_TEMPLATE" ? parseTaskTemplate(wb, file.name) : parseEepWorkbook(wb, file.name);
  } catch (e) {
    return back(e instanceof Error ? e.message : "The file could not be read.");
  }
  // Template / whole-programme files: check every Pulse ID against this program and list the changes for the preview.
  if (kind === "TASK_TEMPLATE") await prepareTemplateImport(program.id, parsed);
  const job = await db.importJob.create({
    data: {
      programId: program.id, kind, fileName: file.name.slice(0, 200), summary: summarize(parsed), issues: parsed.issues,
      parsed: parsed as unknown as Prisma.InputJsonValue, createdById: user.id,
    },
  });
  await audit("IMPORT_UPLOADED", { userId: user.id, entity: "ImportJob", entityId: job.id, detail: { program: program.code, kind, file: file.name } });
  redirect(`/programs/${encodeURIComponent(code)}/import/${job.id}`);
}

export async function commitImport(form: FormData) {
  const id = String(form.get("id") ?? "");
  const job = await db.importJob.findUnique({ where: { id }, include: { program: true } });
  if (!job?.program) throw new Error("Import not found");
  const { user, program } = await programFor(job.program.code);
  // Only one confirm wins (double click, two tabs).
  const claimed = await db.importJob.updateMany({ where: { id, status: "PREVIEW" }, data: { status: "RUNNING" } });
  if (claimed.count !== 1) redirect(`/programs/${encodeURIComponent(program.code)}/import/${id}`);
  try {
    const parsed = job.parsed as unknown as ParsedProgram;
    const result = await writeProgram(program.id, parsed);
    if (parsed.members?.length) result.team = await addTeam(user, program.id, parsed.members);
    await db.importJob.update({ where: { id }, data: { status: "COMMITTED", result: result as unknown as Prisma.InputJsonValue, committedAt: new Date(), parsed: {} } });
    await audit("IMPORT_COMMITTED", { userId: user.id, entity: "ImportJob", entityId: id, detail: { program: program.code, created: result.created, updated: result.updated } });
  } catch (e) {
    console.error("[import] failed", e);
    await db.importJob.update({ where: { id }, data: { status: "FAILED", error: e instanceof Error ? e.message.slice(0, 2000) : "Import failed" } });
  }
  revalidatePath(`/programs/${program.code}`);
  redirect(`/programs/${encodeURIComponent(program.code)}/import/${id}`);
}

/** Team sheet: existing accounts join the program with the role given, within what the importer may grant. */
async function addTeam(user: Awaited<ReturnType<typeof requireUser>>, programId: string, members: { email: string; role: string }[]) {
  const mine = roleIn(user, programId);
  const granter: Role = mine === "CEO" ? "ADMIN" : mine!;
  const out = { added: 0, skipped: [] as string[] };
  for (const m of members) {
    const role = roleFromText(m.role);
    const u = await db.user.findUnique({ where: { email: m.email }, include: { memberships: { where: { programId } } } });
    if (role && u?.memberships[0]?.role === role) continue; // unchanged (whole-programme export lists the whole team)
    if (!role || !u?.active) { out.skipped.push(`${m.email}: ${!role ? `role "${m.role}" not known` : "no active account"}`); continue; }
    const side = isCustomer(u.orgRole) ? "CUSTOMER" : u.orgRole === "CONTRACTOR" ? "CONTRACTOR" : "ORANE";
    if (!canGrant(granter, role, side)) { out.skipped.push(`${m.email}: you can't give ${ROLE_LABEL[role]}`); continue; }
    const had = u.memberships[0]?.role;
    // Changing someone's role needs the right to give the role they have now too (no demoting people above you).
    if (had && !canGrant(granter, had, side)) { out.skipped.push(`${m.email}: you can't change a ${ROLE_LABEL[had]}`); continue; }
    await db.membership.upsert({ where: { userId_programId: { userId: u.id, programId } }, update: { role }, create: { userId: u.id, programId, role } });
    await audit("MEMBERSHIP_SET", { userId: user.id, entity: "User", entityId: u.id, programId, ref: u.name, summary: had ? `changed ${u.name} from ${ROLE_LABEL[had]} to ${ROLE_LABEL[role]} (import)` : `added ${u.name} as ${ROLE_LABEL[role]} (import)` });
    out.added++;
  }
  return out;
}

export async function cancelImport(form: FormData) {
  const id = String(form.get("id") ?? "");
  const job = await db.importJob.findUnique({ where: { id }, include: { program: true } });
  if (!job?.program) throw new Error("Import not found");
  await programFor(job.program.code);
  await db.importJob.updateMany({ where: { id, status: "PREVIEW" }, data: { status: "CANCELLED", parsed: {} } });
  redirect(`/programs/${encodeURIComponent(job.program.code)}/import`);
}
