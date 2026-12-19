"use server";
// Upload -> preview -> confirm for plan imports (EEP workbook or the Pulse task template).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma, Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canGrant, canImportPlan, isCustomer, roleIn, ROLE_LABEL } from "@/lib/permissions";
import type { ParsedProgram } from "./eepWorkbook";
import { writeProgram } from "./writeProgram";
import { startImport } from "./startImport";
import { roleFromText } from "./diff";
import { applyProgramInfo, applyResources } from "./applyMaster";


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
  const kind = form.get("kind") === "TASK_TEMPLATE" ? "TASK_TEMPLATE" : "EEP_WORKBOOK";
  const r = await startImport(program, user.id, form.get("file"), kind);
  const from = form.get("from") === "update" ? "update" : "import";
  if ("error" in r) redirect(`/programs/${encodeURIComponent(code)}/${from}?e=${encodeURIComponent(r.error)}`);
  redirect(`/programs/${encodeURIComponent(code)}/import/${(r as { jobId: string }).jobId}`);
}

export async function commitImport(form: FormData) {
  const id = String(form.get("id") ?? "");
  const job = await db.importJob.findUnique({ where: { id }, include: { program: true } });
  if (!job?.program) throw new Error("Import not found");
  const { user, program } = await programFor(job.program.code);
  // Validation errors stop the save: the file has to be fixed and uploaded again.
  if ((job.parsed as unknown as ParsedProgram).problems?.some((x) => x.level === "error")) redirect(`/programs/${encodeURIComponent(program.code)}/import/${id}`);
  // Only one confirm wins (double click, two tabs).
  const claimed = await db.importJob.updateMany({ where: { id, status: "PREVIEW" }, data: { status: "RUNNING" } });
  if (claimed.count !== 1) redirect(`/programs/${encodeURIComponent(program.code)}/import/${id}`);
  try {
    const parsed = job.parsed as unknown as ParsedProgram;
    const result = await writeProgram(program.id, parsed, user.id);
    if (parsed.members?.length) result.team = await addTeam(user, program.id, parsed.members);
    // master template: Program sheet (details, financials) and Resources sheet
    const role = roleIn(user, program.id)!;
    if (parsed.programInfo) result.program = await applyProgramInfo(program.id, parsed.programInfo, user.id, role === "CEO" ? "ADMIN" : role);
    if (parsed.resourceRows?.length) result.people = await applyResources(program.id, parsed.resourceRows, user.id);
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
