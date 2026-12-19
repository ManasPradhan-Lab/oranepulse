"use server";
// Requirements: FRDs (with the signed PDF), their Gaps, the Gap lifecycle and sign-off, linked tasks and documents.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { parseDateInput } from "@/lib/dates";
import { readTable } from "@/lib/tabular";
import { GAP_STAGE_CODES, SOLUTION_TYPES, isSignedOff, parseStage, stageLabel, stageMoveAllowed } from "@/lib/delivery";
import { back, programAction } from "./context";
import { checkUpload, ensureFolder, saveDocument } from "./docstore";
import { logNote } from "./log";
import { GAP_COLUMNS } from "./columns";
import { nextRef } from "@/lib/refs";

const opt = z.string().optional().transform((s) => (s?.trim() ? s.trim() : null));
const isoOpt = z.string().optional().transform((s) => (s ? new Date(s + "T00:00:00Z") : null));
const reqPage = (code: string, q = "") => `/programs/${code}/requirements${q}`;
const gapPage = (code: string, id: string) => `/programs/${code}/requirements/${encodeURIComponent(id)}`;
/** Where to go after an action: the screen it was sent from (`ret`, only inside this program's Requirements), else `fallback`. */
function dest(form: FormData, code: string, fallback: string) {
  const r = form.get("ret");
  return typeof r === "string" && r.startsWith(reqPage(code)) && !/[\r\n]/.test(r) ? r : fallback;
}

async function loadGap(id: string) {
  const g = await db.gap.findUniqueOrThrow({ where: { id }, include: { frd: { include: { module: { include: { stream: true } } } } } });
  return { g, ...(await programAction(g.frd.module.stream.programId)) };
}

// ---------------------------------------------------------------- FRDs
export async function createFrd(form: FormData) {
  const v = z.object({ programId: z.string(), moduleId: z.string(), title: z.string().trim().min(1).max(200), version: opt, documentId: opt }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const m = await db.module.findUnique({ where: { id: v.moduleId }, include: { stream: true } });
  if (!m || m.stream.programId !== program.id) throw new Error("Module not found");
  if (v.documentId) await checkFrdDoc(program.id, program.code, v.documentId, null);
  const n = await db.frd.count({ where: { moduleId: m.id } });
  const f = await db.frd.create({
    data: { id: `FRD-${randomUUID().slice(0, 8)}`, ref: `${program.number}-FRD-${m.code}${n ? `-${n + 1}` : ""}`, moduleId: m.id, title: v.title, version: v.version, documentId: v.documentId },
  });
  await audit("FRD_CREATED", { userId: user.id, entity: "Frd", entityId: f.id, detail: { ref: f.ref } });
  back(reqPage(program.code, `?frd=${f.id}`), { ok: `${f.ref} created.` });
}

/** A document can be the FRD of one FRD only, and must be in this program. */
async function checkFrdDoc(programId: string, code: string, documentId: string, frdId: string | null) {
  const d = await db.document.findUnique({ where: { id: documentId }, include: { frd: true } });
  if (!d || d.programId !== programId) throw new Error("Document not found");
  if (d.frd && d.frd.id !== frdId) back(reqPage(code, frdId ? `?frd=${frdId}` : ""), { e: `${d.ref ?? d.title} is already the document of ${d.frd.ref}.` });
  return d;
}

/** Links a document already uploaded in Documents as the FRD's file (or unlinks it with an empty value). */
export async function linkFrdDocument(form: FormData) {
  const v = z.object({ frdId: z.string(), documentId: opt }).parse({ frdId: form.get("frdId"), documentId: form.get("documentId") ?? undefined });
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.frdId }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const d = v.documentId ? await checkFrdDoc(program.id, program.code, v.documentId, f.id) : null;
  await db.frd.update({ where: { id: f.id }, data: { documentId: d?.id ?? null } });
  await audit("FRD_DOCUMENT", { userId: user.id, entity: "Frd", entityId: f.id, detail: { frd: f.ref, document: d?.ref ?? null } });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, reqPage(program.code, `?frd=${f.id}`)), { ok: d ? `${d.ref ?? d.title} linked to ${f.ref}.` : `Document unlinked from ${f.ref}.` });
}

export async function updateFrd(form: FormData) {
  const v = z.object({
    id: z.string(), title: z.string().trim().min(1).max(200), version: opt, status: z.enum(["DRAFT", "IN_REVIEW", "SIGNED"]), signedBy: opt, signedOn: isoOpt,
  }).parse(Object.fromEntries(form));
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.id }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  // Marking an FRD signed is a sign-off; other changes are edits.
  if (!(v.status !== f.status && (v.status === "SIGNED" || f.status === "SIGNED") ? may.req.approve : may.req.edit)) throw new Error("Not allowed");
  if (v.status === "SIGNED" && !v.signedOn) back(reqPage(program.code, `?frd=${f.id}`), { e: "Enter the date the customer signed the FRD." });
  await db.frd.update({ where: { id: f.id }, data: { title: v.title, version: v.version, status: v.status, signedBy: v.signedBy, signedOn: v.signedOn } });
  if (v.status !== f.status) await audit("FRD_STATUS", { userId: user.id, entity: "Frd", entityId: f.id, detail: { from: f.status, to: v.status } });
  revalidatePath(reqPage(program.code));
  back(reqPage(program.code, `?frd=${f.id}`), { ok: "FRD saved." });
}

/** Uploads the FRD PDF (first upload creates the vault document, later ones add versions). */
export async function uploadFrdFile(form: FormData) {
  const id = z.string().parse(form.get("frdId"));
  const f = await db.frd.findUniqueOrThrow({ where: { id }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const file = form.get("file");
  const err = checkUpload(file);
  if (err) back(reqPage(program.code, `?frd=${f.id}`), { e: err });
  const folderId = f.documentId ? null : await ensureFolder(program.id, "PROJECT", ["Requirements", f.module.code]);
  const r = await saveDocument({
    programId: program.id, userId: user.id, file: file as File, documentId: f.documentId, folderId, title: `${f.ref ?? f.id} · ${f.title}`,
    kind: "FRD", linkedType: "FRD", linkedId: f.id, note: (form.get("note") as string) || null,
    after: (tx, docId) => (f.documentId ? Promise.resolve() : tx.frd.update({ where: { id: f.id }, data: { documentId: docId } })),
  });
  await audit("DOCUMENT_UPLOADED", { userId: user.id, entity: "Document", entityId: r.documentId, detail: { frd: f.ref, version: r.version } });
  revalidatePath(reqPage(program.code));
  back(reqPage(program.code, `?frd=${f.id}`), { ok: r.version > 1 ? `FRD version ${r.version} uploaded.` : "FRD uploaded." });
}

// ---------------------------------------------------------------- Gaps
const GapFields = z.object({
  title: z.string().trim().min(1).max(500), detail: opt, owner: opt, milestoneId: opt, due: isoOpt, gapType: opt, priority: opt, deliveredBy: opt,
});

async function checkMilestone(programId: string, milestoneId: string | null) {
  if (!milestoneId) return;
  const m = await db.milestone.findUnique({ where: { id: milestoneId } });
  if (!m || m.programId !== programId) throw new Error("Milestone not found");
}

export async function createGap(form: FormData) {
  const v = GapFields.extend({ frdId: z.string(), gapCode: z.string().trim().min(1).max(40) }).parse(Object.fromEntries(form));
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.frdId }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  await checkMilestone(program.id, v.milestoneId);
  if (await db.gap.findFirst({ where: { gapCode: v.gapCode, frd: { module: { stream: { programId: program.id } } } } }))
    back(reqPage(program.code, `?frd=${f.id}`), { e: `Gap ${v.gapCode} already exists in this program.` });
  const { frdId, gapCode, ...rest } = v;
  const g = await db.gap.create({ data: { id: `GAP-${randomUUID().slice(0, 8)}`, frdId, gapCode, ...rest } });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, text: "Gap created.", kind: "STATUS" });
  revalidatePath(reqPage(program.code));
  back(form.get("ret") ? reqPage(program.code, `?frd=${f.id}&gap=${g.id}`) : gapPage(program.code, g.id), { ok: `${g.gapCode} created.` });
}

export async function updateGap(form: FormData) {
  const v = GapFields.extend({ id: z.string() }).parse(Object.fromEntries(form));
  const { g, program, may } = await loadGap(v.id);
  if (!may.req.edit) throw new Error("Not allowed");
  await checkMilestone(program.id, v.milestoneId);
  const { id, ...data } = v;
  await db.gap.update({ where: { id }, data });
  revalidatePath(gapPage(program.code, g.id));
  back(gapPage(program.code, g.id), { ok: "Gap saved." });
}

export async function moveGapStage(form: FormData) {
  const v = z.object({ id: z.string(), to: z.enum(GAP_STAGE_CODES as [string, ...string[]]), comment: opt }).parse(Object.fromEntries(form));
  const { g, program, may, user } = await loadGap(v.id);
  const why = stageMoveAllowed(g.stage, v.to, { edit: may.req.edit, approve: may.req.approve });
  if (why) back(dest(form, program.code, gapPage(program.code, g.id)), { e: why });
  const signing = !isSignedOff(g.stage) && isSignedOff(v.to);
  const unsigning = isSignedOff(g.stage) && !isSignedOff(v.to);
  await db.$transaction(async (tx) => {
    await tx.gap.update({
      where: { id: g.id },
      data: {
        stage: v.to,
        ...(signing ? { signedOffById: user.id, signedOffAt: new Date(), signoffComment: v.comment } : {}),
        ...(unsigning ? { signedOffById: null, signedOffAt: null, signoffComment: null } : {}),
      },
    });
    await logNote({
      programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: signing || unsigning ? "SIGNOFF" : "STAGE",
      text: `${stageLabel(g.stage)} → ${stageLabel(v.to)}${signing ? (may.customer ? " (signed off by the customer)" : " (sign-off recorded on behalf of the customer)") : ""}${unsigning ? " (sign-off withdrawn)" : ""}${v.comment ? `: ${v.comment}` : ""}`,
    }, tx);
  });
  await audit(signing ? "GAP_SIGNED_OFF" : unsigning ? "GAP_SIGNOFF_WITHDRAWN" : "GAP_STAGE", { userId: user.id, entity: "Gap", entityId: g.id, detail: { gap: g.gapCode, from: g.stage, to: v.to } });
  revalidatePath(gapPage(program.code, g.id));
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, gapPage(program.code, g.id)), { ok: `${g.gapCode} is now ${stageLabel(v.to)}.` });
}

const GAP_DOC_KINDS = ["SOLUTION", "SIGNOFF", "TRAINING"] as const;
export async function uploadGapDoc(form: FormData) {
  const v = z.object({ gapId: z.string(), kind: z.enum(GAP_DOC_KINDS) }).parse({ gapId: form.get("gapId"), kind: form.get("kind") });
  const { g, program, may, user } = await loadGap(v.gapId);
  if (!(v.kind === "SIGNOFF" ? may.req.approve || may.req.edit : may.req.edit)) throw new Error("Not allowed");
  const file = form.get("file");
  const err = checkUpload(file);
  if (err) back(gapPage(program.code, g.id), { e: err });
  const existing = await db.document.findFirst({ where: { programId: program.id, linkedType: "GAP", linkedId: g.id, kind: v.kind } });
  const label = { SOLUTION: "Solution Document", SIGNOFF: "Customer Sign-off", TRAINING: "Training Document" }[v.kind];
  const r = await saveDocument({
    programId: program.id, userId: user.id, file: file as File, documentId: existing?.id,
    folderId: existing ? null : await ensureFolder(program.id, "PROJECT", ["Requirements", g.frd.module.code, g.gapCode]),
    title: `${g.gapCode} · ${label}`, kind: v.kind, linkedType: "GAP", linkedId: g.id,
  });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `${label} uploaded (v${r.version}).` });
  revalidatePath(gapPage(program.code, g.id));
  back(gapPage(program.code, g.id), { ok: `${label} v${r.version} uploaded.` });
}

async function checkSolution(gapId: string, solutionId: string | null) {
  if (!solutionId) return null;
  const s = await db.solution.findUnique({ where: { id: solutionId } });
  if (!s || s.gapId !== gapId) throw new Error("Solution not found");
  return s;
}

export async function linkGapTask(form: FormData) {
  const v = z.object({ gapId: z.string(), taskId: z.string(), solutionId: opt }).parse({ gapId: form.get("gapId"), taskId: form.get("taskId"), solutionId: form.get("solutionId") ?? undefined });
  const { g, program, may, user } = await loadGap(v.gapId);
  const to = dest(form, program.code, gapPage(program.code, g.id));
  if (!may.req.edit) throw new Error("Not allowed");
  if (!v.taskId) back(to, { e: "Pick a task from the list." });
  const t = await db.task.findUnique({ where: { id: v.taskId }, include: { module: { include: { stream: true } } } });
  if (!t || t.module.stream.programId !== program.id) throw new Error("Task not found");
  const sol = await checkSolution(g.id, v.solutionId);
  await db.taskGap.upsert({ where: { taskId_gapId: { taskId: t.id, gapId: g.id } }, update: { solutionId: sol?.id ?? null }, create: { taskId: t.id, gapId: g.id, solutionId: sol?.id ?? null } });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `Linked task ${t.ref ?? t.id} ${t.title}${sol ? ` under ${sol.code}` : ""}.` });
  revalidatePath(reqPage(program.code));
  back(to, { ok: "Task linked." });
}

/** Moves a linked task under another Solution ID of the same Gap (or under none). */
export async function setTaskSolution(form: FormData) {
  const v = z.object({ gapId: z.string(), taskId: z.string(), solutionId: opt }).parse({ gapId: form.get("gapId"), taskId: form.get("taskId"), solutionId: form.get("solutionId") ?? undefined });
  const { g, program, may } = await loadGap(v.gapId);
  if (!may.req.edit) throw new Error("Not allowed");
  const sol = await checkSolution(g.id, v.solutionId);
  await db.taskGap.updateMany({ where: { gapId: g.id, taskId: v.taskId }, data: { solutionId: sol?.id ?? null } });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, gapPage(program.code, g.id)), { ok: sol ? `Task moved under ${sol.code}.` : "Task is now under the Gap only." });
}

/**
 * Splits a Gap into new tasks: one task per line, in the FRD's module of the one master task table, linked to the Gap
 * (and to a Solution ID when picked). Owner and due are optional and apply to every new task.
 */
export async function splitGapTasks(form: FormData) {
  const v = z.object({ gapId: z.string(), lines: z.string().max(8000), solutionId: opt, owner: opt, due: isoOpt })
    .parse({ gapId: form.get("gapId"), lines: form.get("lines") ?? "", solutionId: form.get("solutionId") ?? undefined, owner: form.get("owner") ?? undefined, due: form.get("due") ?? undefined });
  const { g, program, may, user } = await loadGap(v.gapId);
  const to = dest(form, program.code, gapPage(program.code, g.id));
  if (!may.req.edit || may.customer) back(to, { e: "Creating tasks needs the right to edit Gaps." });
  const titles = v.lines.split(/\r?\n/).map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).map((l) => l.slice(0, 300));
  if (!titles.length) back(to, { e: "Write one task per line." });
  if (titles.length > 50) back(to, { e: "Up to 50 tasks at a time." });
  const sol = await checkSolution(g.id, v.solutionId);
  const owner = v.owner ? await db.user.findFirst({ where: { name: { equals: v.owner, mode: "insensitive" }, active: true }, select: { id: true, name: true } }) : null;
  const refs = await db.$transaction(async (tx) => {
    const last = await tx.task.aggregate({ where: { moduleId: g.frd.moduleId }, _max: { sortOrder: true } });
    let order = (last._max.sortOrder ?? 0) + 1;
    const out: string[] = [];
    for (const title of titles) {
      const ref = await nextRef(tx, program.id, "TSK");
      const t = await tx.task.create({
        data: {
          id: `T-${ref}`, ref, moduleId: g.frd.moduleId, milestoneId: g.milestoneId, title, detail: `For Gap ${g.gapCode}${sol ? ` · Solution ${sol.code}` : ""}: ${g.title}`.slice(0, 2000),
          ownerId: owner?.id ?? null, ownerName: owner?.name ?? v.owner, plannedEnd: v.due ?? g.due, sortOrder: order++,
        },
      });
      await tx.taskGap.create({ data: { taskId: t.id, gapId: g.id, solutionId: sol?.id ?? null } });
      out.push(ref);
    }
    return out;
  });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `${refs.length} task${refs.length === 1 ? "" : "s"} created${sol ? ` under ${sol.code}` : ""}: ${refs.join(", ")}.` });
  await audit("TASK_CREATED", { userId: user.id, entity: "Gap", entityId: g.id, detail: { gap: g.gapCode, tasks: refs } });
  revalidatePath(reqPage(program.code));
  back(to, { ok: `${refs.length} task${refs.length === 1 ? "" : "s"} added to the ${g.frd.module.code} plan.` });
}

// ---------------------------------------------------------------- Solution IDs
export async function addSolution(form: FormData) {
  const v = z.object({ gapId: z.string(), code: z.string().trim().min(1).max(40), type: z.enum(SOLUTION_TYPES).optional().or(z.literal("").transform(() => undefined)), title: z.string().trim().min(1).max(300), documentId: opt })
    .parse({ gapId: form.get("gapId"), code: form.get("code"), type: form.get("type") ?? undefined, title: form.get("title"), documentId: form.get("documentId") ?? undefined });
  const { g, program, may, user } = await loadGap(v.gapId);
  const to = dest(form, program.code, gapPage(program.code, g.id));
  if (!may.req.edit) throw new Error("Not allowed");
  const dup = await db.solution.findFirst({ where: { code: { equals: v.code, mode: "insensitive" }, gap: { frd: { module: { stream: { programId: program.id } } } } }, include: { gap: true } });
  if (dup) back(to, { e: `Solution ID ${dup.code} is already used by ${dup.gap.gapCode}.` });
  if (v.documentId && !(await db.document.count({ where: { id: v.documentId, programId: program.id } }))) throw new Error("Document not found");
  const s = await db.solution.create({ data: { id: `SOL-${randomUUID().slice(0, 8)}`, gapId: g.id, code: v.code, type: v.type ?? null, title: v.title, documentId: v.documentId } });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `Solution ${s.code} added${s.type ? ` (${s.type})` : ""}: ${s.title}.` });
  revalidatePath(reqPage(program.code));
  back(to, { ok: `Solution ${s.code} added to ${g.gapCode}.` });
}

/** Links (or unlinks) the solution document (FS/TS) of a Solution ID: any document already in this program's Documents. */
export async function setSolutionDocument(form: FormData) {
  const v = z.object({ id: z.string(), documentId: opt }).parse({ id: form.get("id"), documentId: form.get("documentId") ?? undefined });
  const s = await db.solution.findUniqueOrThrow({ where: { id: v.id } });
  const { g, program, may } = await loadGap(s.gapId);
  if (!may.req.edit) throw new Error("Not allowed");
  if (v.documentId && !(await db.document.count({ where: { id: v.documentId, programId: program.id } }))) throw new Error("Document not found");
  await db.solution.update({ where: { id: s.id }, data: { documentId: v.documentId } });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, gapPage(program.code, g.id)), { ok: v.documentId ? `Document linked to ${s.code}.` : `Document unlinked from ${s.code}.` });
}

export async function deleteSolution(form: FormData) {
  const id = z.string().parse(form.get("id"));
  const s = await db.solution.findUniqueOrThrow({ where: { id } });
  const { g, program, may, user } = await loadGap(s.gapId);
  if (!may.req.edit) throw new Error("Not allowed");
  await db.solution.delete({ where: { id } }); // linked tasks stay on the Gap (solutionId set to null)
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `Solution ${s.code} removed; its tasks stay linked to the Gap.` });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, gapPage(program.code, g.id)), { ok: `Solution ${s.code} removed.` });
}

export async function unlinkGapTask(form: FormData) {
  const v = z.object({ gapId: z.string(), taskId: z.string() }).parse(Object.fromEntries(form));
  const { g, program, may, user } = await loadGap(v.gapId);
  if (!may.req.edit) throw new Error("Not allowed");
  await db.taskGap.deleteMany({ where: { taskId: v.taskId, gapId: g.id } });
  await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, kind: "LINK", text: `Unlinked task ${v.taskId}.` });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, gapPage(program.code, g.id)), { ok: "Task unlinked." });
}

// ---------------------------------------------------------------- import
/** Gaps from the customer's FRD register. Matches on Gap ID inside the program; FRDs are created per module when missing. */
export async function importGaps(form: FormData) {
  const programId = z.string().parse(form.get("programId"));
  const { program, may, user } = await programAction(programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) back(reqPage(program.code), { e: "Choose a file to import." });
  const { rows, missing } = await readTable(file as File, GAP_COLUMNS).catch((e: Error) => back(reqPage(program.code), { e: e.message }));
  if (missing.length) back(reqPage(program.code), { e: `Missing column: ${missing.join(", ")}. Download the template for the layout.` });

  const modules = await db.module.findMany({ where: { stream: { programId } }, include: { frds: true } });
  const milestones = await db.milestone.findMany({ where: { programId } });
  const gaps = await db.gap.findMany({ where: { frd: { module: { stream: { programId } } } } });
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    const mod = modules.find((m) => m.code.toLowerCase() === r.module.toLowerCase());
    let frd = r.frd ? modules.flatMap((m) => m.frds).find((f) => [f.ref, f.id].some((x) => x?.toLowerCase() === r.frd.toLowerCase())) : mod?.frds[0];
    if (!frd && !mod) { errors.push(`Row ${line}: module "${r.module}" not found`); continue; }
    if (!frd && mod) {
      frd = await db.frd.create({ data: { id: `FRD-${randomUUID().slice(0, 8)}`, ref: `${program.number}-FRD-${mod.code}`, moduleId: mod.id, title: `${mod.name} functional requirements (FRD)` } });
      mod.frds.push(frd);
    }
    const stage = r.stage ? parseStage(r.stage) : null;
    if (r.stage && !stage) { errors.push(`Row ${line}: stage "${r.stage}" not known`); continue; }
    if (stage && isSignedOff(stage) && !may.req.approve) { errors.push(`Row ${line}: you cannot import a signed-off stage`); continue; }
    const due = r.due ? parseDateInput(r.due) : null;
    if (r.due && !due) { errors.push(`Row ${line}: due date "${r.due}" not understood`); continue; }
    const modOfFrd = modules.find((m) => m.id === frd!.moduleId)!;
    const ms = r.milestone ? milestones.find((m) => m.ref === r.milestone) ?? milestones.find((m) => m.code === r.milestone && m.streamId === modOfFrd.streamId) ?? milestones.find((m) => m.code === r.milestone) : null;
    if (r.milestone && !ms) { errors.push(`Row ${line}: milestone "${r.milestone}" not found`); continue; }
    const data = {
      title: r.title.slice(0, 500), detail: r.detail || null, owner: r.owner || null, gapType: r.type || null, priority: r.priority || null,
      deliveredBy: r.deliveredBy || null, sourceStatus: r.sourceStatus || null, due, milestoneId: ms?.id ?? null, ...(stage ? { stage } : {}),
    };
    const ex = gaps.find((g) => g.gapCode.toLowerCase() === r.gapCode.toLowerCase());
    if (ex) { await db.gap.update({ where: { id: ex.id }, data }); updated++; }
    else {
      const g = await db.gap.create({ data: { id: `GAP-${randomUUID().slice(0, 8)}`, frdId: frd!.id, gapCode: r.gapCode, ...data } });
      gaps.push(g); added++;
    }
  }
  await audit("GAPS_IMPORTED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated, errors: errors.length } });
  revalidatePath(reqPage(program.code));
  back(reqPage(program.code), errors.length
    ? { e: `Imported ${added} new and ${updated} updated. ${errors.length} rows skipped: ${errors.slice(0, 3).join("; ")}${errors.length > 3 ? " …" : ""}` }
    : { ok: `Imported ${added} new and ${updated} updated Gaps.` });
}
