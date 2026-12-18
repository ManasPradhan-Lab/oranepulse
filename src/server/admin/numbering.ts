"use server";
// Admin › Numbering: engagement types (first digit of the project number) and per-program sequences.
// Numbers never reset and are never reused, so a sequence can only move forward (e.g. to continue from a legacy tracker).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEdit } from "@/lib/permissions";
import { formatRef, REF_CODES, type RefCode } from "@/lib/refs";

const go = (q: string): never => { revalidatePath("/admin"); redirect(`/admin?tab=numbering&${q}`); };
async function requireAdmin() {
  const user = await requireUser();
  if (!canEdit(user.orgRole, "ADMIN")) throw new Error("Not allowed");
  return user;
}

export async function saveProjectType(form: FormData) {
  const admin = await requireAdmin();
  const digit = Number(form.get("digit"));
  const name = String(form.get("name") ?? "").trim();
  if (!Number.isInteger(digit) || digit < 1 || digit > 9) go("e=" + encodeURIComponent("The first digit must be 1 to 9."));
  if (name.length < 2 || name.length > 60) go("e=" + encodeURIComponent("Type name: 2 to 60 characters."));
  const before = await db.projectType.findUnique({ where: { digit } });
  await db.projectType.upsert({ where: { digit }, update: { name }, create: { digit, name } });
  await audit(before ? "PROJECT_TYPE_RENAMED" : "PROJECT_TYPE_ADDED", { userId: admin.id, entity: "ProjectType", entityId: String(digit), summary: before ? `renamed engagement type ${digit} from ${before.name} to ${name}` : `added engagement type ${digit} ${name}` });
  go("saved=1");
}

export async function moveSequence(form: FormData) {
  const admin = await requireAdmin();
  const programId = String(form.get("programId") ?? "");
  const code = String(form.get("code") ?? "") as RefCode;
  const next = Number(form.get("next"));
  if (!REF_CODES.includes(code)) go("e=" + encodeURIComponent("Unknown record code."));
  const p = await db.program.findUnique({ where: { id: programId } });
  if (!p) go("e=" + encodeURIComponent("Program not found."));
  const cur = await db.sequence.findUnique({ where: { programId_code: { programId, code } } });
  const from = cur?.next ?? 1;
  if (!Number.isInteger(next) || next <= from) go("e=" + encodeURIComponent(`Numbers only move forward: the next ${code} for ${p!.code} must be above ${from}.`));
  if (next > 999999) go("e=" + encodeURIComponent("Too large."));
  // Only ever raises: if a number was taken meanwhile past the target, nothing changes, so no number is reused.
  const moved = cur
    ? (await db.sequence.updateMany({ where: { programId, code, next: { lt: next } }, data: { next } })).count
    : (await db.sequence.createMany({ data: [{ programId, code, next }], skipDuplicates: true })).count;
  if (!moved) go("e=" + encodeURIComponent("Someone used a number meanwhile. Reload and try again."));
  await audit("SEQUENCE_MOVED", { userId: admin.id, entity: "Program", entityId: programId, programId, ref: `${p!.number}-${code}`, summary: `moved the next ${code} number from ${formatRef(p!.number, code, from)} to ${formatRef(p!.number, code, next)}` });
  go("saved=1");
}
