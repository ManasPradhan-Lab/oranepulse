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
import { docName, matchDoc } from "@/lib/docMatch";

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
/** FRD cover fields (Manas 19 Dec): everything optional except the title. */
const FrdFields = z.object({
  title: z.string().trim().min(1).max(200), version: opt, docOn: isoOpt, preparedBy: opt, reviewedBy: opt, project: opt, sourceSessions: opt, scope: opt,
  signedBy: opt, signedOn: isoOpt, moduleId: opt,
});
const frdData = (v: z.infer<typeof FrdFields>) => ({
  title: v.title, version: v.version, preparedBy: v.preparedBy, reviewedBy: v.reviewedBy, project: v.project,
  sourceSessions: v.sourceSessions?.slice(0, 1000) ?? null, scope: v.scope?.slice(0, 2000) ?? null, signedBy: v.signedBy, signedOn: v.signedOn,
  // the Date is a real date (Manas 19 Dec); setting one replaces any old free text kept from before
  docOn: v.docOn, ...(v.docOn ? { docDate: null } : {}),
});

/** The module an FRD belongs to; no module picked = the program's "General (Program Level)" bucket (created on first use). */
async function frdModule(programId: string, moduleId: string | null) {
  if (moduleId) {
    const m = await db.module.findUnique({ where: { id: moduleId }, include: { stream: true } });
    if (!m || m.stream.programId !== programId) throw new Error("Module not found");
    return m;
  }
  const found = await db.module.findFirst({ where: { code: "GEN", stream: { programId } } });
  if (found) return found;
  const stream = await db.stream.findFirst({ where: { programId }, orderBy: { id: "asc" } });
  if (!stream) throw new Error("The program has no stream yet. Set it up first.");
  return db.module.upsert({ where: { id: `MOD-${programId}-GEN` }, update: {}, create: { id: `MOD-${programId}-GEN`, streamId: stream.id, code: "GEN", name: "General (Program Level)", weightPct: 0 } });
}

export async function createFrd(form: FormData) {
  const v = FrdFields.extend({ programId: z.string(), documentId: opt, status: z.enum(["DRAFT", "IN_REVIEW", "SIGNED"]).optional() }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  if (v.status === "SIGNED" && !may.req.approve) throw new Error("Not allowed");
  const files = form.getAll("file").filter((x): x is File => x instanceof File && x.size > 0);
  for (const file of files) { const err = checkUpload(file); if (err) back(reqPage(program.code), { e: `${file.name}: ${err}` }); }
  const m = await frdModule(program.id, v.moduleId);
  if (v.documentId) await checkFrdDoc(program.id, program.code, v.documentId, null);
  const n = await db.frd.count({ where: { moduleId: m.id } });
  const f = await db.frd.create({
    data: { id: `FRD-${randomUUID().slice(0, 8)}`, ref: `${program.number}-FRD-${m.code}${n ? `-${n + 1}` : ""}`, moduleId: m.id, status: v.status ?? "DRAFT", documentId: v.documentId, ...frdData(v) },
  });
  if (v.documentId) await db.document.update({ where: { id: v.documentId }, data: { linkedType: "FRD", linkedId: f.id } });
  await audit("FRD_CREATED", { userId: user.id, entity: "Frd", entityId: f.id, detail: { ref: f.ref } });
  if (files.length) await attachFrdFiles({ ...f, module: m }, program.id, user.id, files, null, null);
  revalidatePath(reqPage(program.code));
  back(reqPage(program.code, `?frd=${f.id}`), { ok: `${f.ref} created.` });
}

/** A document can be the FRD of one FRD only, and must be in this program. */
async function checkFrdDoc(programId: string, code: string, documentId: string, frdId: string | null) {
  const d = await db.document.findUnique({ where: { id: documentId }, include: { frd: true } });
  if (!d || d.programId !== programId) throw new Error("Document not found");
  const where = reqPage(code, frdId ? `?frd=${frdId}` : "");
  if (d.frd && d.frd.id !== frdId) back(where, { e: `${d.ref ?? d.title} is already the document of ${d.frd.ref}.` });
  if (d.linkedType && !(d.linkedType === "FRD" && d.linkedId === frdId)) back(where, { e: `${d.ref ?? d.title} already belongs to another record (${d.linkedType}).` });
  return d;
}

/** Links a document already uploaded in Documents as the FRD's file (or unlinks it with an empty value). */
export async function linkFrdDocument(form: FormData) {
  const v = z.object({ frdId: z.string(), documentId: z.string() }).parse({ frdId: form.get("frdId"), documentId: form.get("documentId") });
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.frdId }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const d = await checkFrdDoc(program.id, program.code, v.documentId, f.id);
  await db.$transaction([
    db.document.update({ where: { id: d.id }, data: { linkedType: "FRD", linkedId: f.id } }),
    ...(f.documentId ? [] : [db.frd.update({ where: { id: f.id }, data: { documentId: d.id } })]),
  ]);
  await audit("FRD_DOCUMENT", { userId: user.id, entity: "Frd", entityId: f.id, detail: { frd: f.ref, document: d.ref } });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, reqPage(program.code, `?frd=${f.id}`)), { ok: `${d.ref ?? d.title} attached to ${f.ref}.` });
}

export async function updateFrd(form: FormData) {
  const v = FrdFields.extend({ id: z.string(), status: z.enum(["DRAFT", "IN_REVIEW", "SIGNED"]) }).parse(Object.fromEntries(form));
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.id }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  // Marking an FRD signed is a sign-off; other changes are edits.
  if (!(v.status !== f.status && (v.status === "SIGNED" || f.status === "SIGNED") ? may.req.approve : may.req.edit)) throw new Error("Not allowed");
  // Cover fields are edits; a sign-off-only user (customer) can change status and the signed-off fields alone.
  const data = may.req.edit ? { ...frdData(v), moduleId: (await frdModule(program.id, v.moduleId)).id } : { signedBy: v.signedBy, signedOn: v.signedOn };
  await db.frd.update({ where: { id: f.id }, data: { ...data, status: v.status } });
  if (v.status !== f.status) await audit("FRD_STATUS", { userId: user.id, entity: "Frd", entityId: f.id, detail: { from: f.status, to: v.status } });
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, reqPage(program.code, `?frd=${f.id}`)), { ok: "FRD saved." });
}

/**
 * Deletes an FRD with its Gaps (Manas 19 Dec: from the left pane). The Gaps' Solution IDs and task links go with them;
 * the tasks stay in the plan (their FRD/Gap is cleared) and attached files stay in Documents, unlinked.
 */
export async function deleteFrd(form: FormData) {
  const v = z.object({ id: z.string(), confirm: z.literal("yes") }).parse(Object.fromEntries(form));
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.id }, include: { module: { include: { stream: true } }, _count: { select: { gaps: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit || may.customer) throw new Error("Not allowed");
  await db.$transaction([
    db.document.updateMany({ where: { programId: program.id, linkedType: "FRD", linkedId: f.id }, data: { linkedType: null, linkedId: null } }),
    db.frd.delete({ where: { id: f.id } }),
  ]);
  await audit("FRD_DELETED", { userId: user.id, programId: program.id, ref: f.ref ?? undefined, entity: "Frd", entityId: f.id, detail: { ref: f.ref, title: f.title, gaps: f._count.gaps } });
  revalidatePath(reqPage(program.code));
  back(reqPage(program.code), { ok: `${f.ref ?? f.title} deleted with its ${f._count.gaps} Gap${f._count.gaps === 1 ? "" : "s"}. Tasks and files were kept.` });
}

/**
 * Attaches files to an FRD (Manas 19 Dec: more than one document per FRD, each kept in the Documents vault too).
 * Every file becomes its own document under Project Vault › Requirements › <module>, linked to the FRD. The first one
 * becomes the FRD's main document (the preview). With `documentId`, the one file is a new version of that document instead.
 */
export async function uploadFrdFile(form: FormData) {
  const id = z.string().parse(form.get("frdId"));
  const f = await db.frd.findUniqueOrThrow({ where: { id }, include: { module: { include: { stream: true } } } });
  const { program, may, user } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const to = dest(form, program.code, reqPage(program.code, `?frd=${f.id}`));
  const files = form.getAll("file").filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) back(to, { e: "Choose a file to upload." });
  for (const file of files) { const err = checkUpload(file); if (err) back(to, { e: `${file.name}: ${err}` }); }
  const versionOf = (form.get("documentId") as string) || null;
  if (versionOf && !(await db.document.count({ where: { id: versionOf, programId: program.id, OR: [{ frd: { id: f.id } }, { linkedType: "FRD", linkedId: f.id }] } }))) throw new Error("Document not found");
  const done = await attachFrdFiles(f, program.id, user.id, versionOf ? files.slice(0, 1) : files, versionOf, (form.get("note") as string) || null);
  revalidatePath(reqPage(program.code));
  back(to, { ok: versionOf ? "New version uploaded." : `${done.length} document${done.length === 1 ? "" : "s"} attached to ${f.ref} and saved in Documents.` });
}

type FrdForFiles = { id: string; ref: string | null; title: string; documentId: string | null; module: { code: string } };
async function attachFrdFiles(f: FrdForFiles, programId: string, userId: string, files: File[], versionOf: string | null, note: string | null) {
  const folderId = versionOf ? null : await ensureFolder(programId, "PROJECT", ["Requirements", f.module.code]);
  let main = f.documentId;
  const done: string[] = [];
  for (const file of files) {
    const title = versionOf ? "" : main ? `${f.ref ?? f.id} · ${file.name.replace(/\.[^.]+$/, "")}` : `${f.ref ?? f.id} · ${f.title}`;
    const r = await saveDocument({
      programId, userId, file, documentId: versionOf, folderId, title: title.slice(0, 200), kind: "FRD", linkedType: "FRD", linkedId: f.id, note,
      after: (tx, docId) => (main ? Promise.resolve() : tx.frd.update({ where: { id: f.id }, data: { documentId: docId } })),
    });
    main = main ?? r.documentId;
    done.push(file.name);
    await audit("DOCUMENT_UPLOADED", { userId, entity: "Document", entityId: r.documentId, detail: { frd: f.ref, version: r.version } });
  }
  return done;
}

/** Detaches an extra document from an FRD (it stays in Documents), or makes it the FRD's main document. */
export async function frdAttachment(form: FormData) {
  const v = z.object({ frdId: z.string(), documentId: z.string(), op: z.enum(["detach", "main"]) }).parse(Object.fromEntries(form));
  const f = await db.frd.findUniqueOrThrow({ where: { id: v.frdId }, include: { module: { include: { stream: true } } } });
  const { program, may } = await programAction(f.module.stream.programId);
  if (!may.req.edit) throw new Error("Not allowed");
  const d = await db.document.findFirst({ where: { id: v.documentId, programId: program.id, OR: [{ frd: { id: f.id } }, { linkedType: "FRD", linkedId: f.id }] } });
  if (!d) throw new Error("Document not found");
  if (v.op === "main") {
    await db.$transaction([
      db.document.update({ where: { id: d.id }, data: { linkedType: "FRD", linkedId: f.id } }),
      ...(f.documentId ? [db.document.update({ where: { id: f.documentId }, data: { linkedType: "FRD", linkedId: f.id } })] : []),
      db.frd.update({ where: { id: f.id }, data: { documentId: d.id } }),
    ]);
  } else {
    await db.$transaction([
      db.document.update({ where: { id: d.id }, data: { linkedType: null, linkedId: null } }),
      ...(f.documentId === d.id ? [db.frd.update({ where: { id: f.id }, data: { documentId: null } })] : []),
    ]);
  }
  revalidatePath(reqPage(program.code));
  back(dest(form, program.code, reqPage(program.code, `?frd=${f.id}`)), { ok: v.op === "main" ? `${d.ref ?? d.title} is now the main FRD document.` : `${d.ref ?? d.title} detached (it stays in Documents).` });
}

// ---------------------------------------------------------------- Gaps
const GapFields = z.object({
  title: z.string().trim().min(1).max(500), detail: opt, owner: opt, milestoneId: opt, due: isoOpt, gapType: opt, priority: opt, deliveredBy: opt,
  sourceDoc: opt, area: opt, asIs: opt, toBe: opt, resolution: opt, sourceStatus: opt,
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
  // Source Document: linked to the file in Documents it names (file name, title or reference), else kept as text.
  const docRows = data.sourceDoc ? await db.document.findMany({ where: { programId: program.id, vault: "PROJECT" }, select: { id: true, ref: true, title: true, versions: { orderBy: { version: "desc" }, take: 1, select: { fileName: true } } } }) : [];
  const src = matchDoc(data.sourceDoc, docRows.map((d) => ({ id: d.id, ref: d.ref, title: d.title, file: d.versions[0]?.fileName ?? null })));
  await db.gap.update({ where: { id }, data: { ...data, sourceDoc: src ? docName(src) : data.sourceDoc, sourceDocId: src?.id ?? null } });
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
  const srcDocs = (await db.document.findMany({ where: { programId, vault: "PROJECT" }, select: { id: true, ref: true, title: true, versions: { orderBy: { version: "desc" }, take: 1, select: { fileName: true } } } }))
    .map((d) => ({ id: d.id, ref: d.ref, title: d.title, file: d.versions[0]?.fileName ?? null }));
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
      ...((src) => ({ sourceDoc: src ? docName(src) : r.sourceDoc || null, sourceDocId: src?.id ?? null }))(matchDoc(r.sourceDoc, srcDocs)), area: r.area || null, asIs: r.asIs || null, toBe: r.toBe || null, resolution: r.resolution || null,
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
