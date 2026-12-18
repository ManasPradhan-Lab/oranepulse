"use server";
// Risks, Open Items and Decisions, Deliverables, Scope: create, edit, sign-off, import.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { readTable, type Column } from "@/lib/tabular";
import { severityOf } from "@/lib/delivery";
import { back, programAction } from "./context";
import { checkUpload, ensureFolder, saveDocument } from "./docstore";
import { logNote } from "./log";
import { DECISION_COLUMNS, DELIVERABLE_COLUMNS, RISK_COLUMNS, SCOPE_COLUMNS } from "./columns";

const opt = z.string().optional().transform((s) => (s?.trim() ? s.trim() : null));
const isoOpt = z.string().optional().transform((s) => (s ? new Date(s + "T00:00:00Z") : null));
const score = z.string().optional().transform((s) => (s ? Math.min(5, Math.max(1, Math.round(Number(s)) || 3)) : null));
const page = (code: string, section: string, id?: string) => `/programs/${code}/${section}${id ? `/${encodeURIComponent(id)}` : ""}`;

async function importRows(form: FormData, section: string, columns: Column[], allowed: (may: Awaited<ReturnType<typeof programAction>>["may"]) => boolean) {
  const programId = z.string().parse(form.get("programId"));
  const ctx = await programAction(programId);
  if (!allowed(ctx.may)) throw new Error("Not allowed");
  const file = form.get("file");
  const to = page(ctx.program.code, section);
  if (!(file instanceof File) || !file.size) back(to, { e: "Choose a file to import." });
  const { rows, missing } = await readTable(file as File, columns).catch((e: Error) => back(to, { e: e.message }));
  if (missing.length) back(to, { e: `Missing column: ${missing.join(", ")}. Download the template for the layout.` });
  return { ...ctx, rows, to };
}

function done(to: string, what: string, added: number, updated: number, errors: string[]): never {
  back(to, errors.length
    ? { e: `Imported ${added} new and ${updated} updated. ${errors.length} rows skipped: ${errors.slice(0, 3).join("; ")}${errors.length > 3 ? " …" : ""}` }
    : { ok: `Imported ${added} new and ${updated} updated ${what}.` });
}

const date = (s: string) => (s ? parseDateInput(s) : null);

// ---------------------------------------------------------------- risks
const RiskFields = z.object({
  title: z.string().trim().min(1).max(500), area: opt, module: opt, likelihood: score, impactScore: score, impact: opt, mitigation: opt,
  ownerName: opt, dueDate: isoOpt, status: z.string().trim().min(1).max(40).default("Open"),
});
const withSeverity = <T extends { likelihood: number | null; impactScore: number | null }>(v: T) =>
  ({ ...v, severity: v.likelihood && v.impactScore ? severityOf(v.likelihood, v.impactScore) : undefined });

export async function createRisk(form: FormData) {
  const v = RiskFields.extend({ programId: z.string() }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.risk.edit) throw new Error("Not allowed");
  const { programId, ...rest } = withSeverity(v);
  const r = await db.$transaction(async (tx) => tx.risk.create({ data: { id: `RSK-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, programId, "RSK"), programId, ...rest, severity: rest.severity ?? "Medium" } }));
  await logNote({ programId, entity: "RISK", entityId: r.id, userId: user.id, kind: "STATUS", text: "Risk raised." });
  revalidatePath(page(program.code, "risks"));
  back(page(program.code, "risks", r.id), { ok: `${r.ref} raised.` });
}

export async function updateRisk(form: FormData) {
  const v = RiskFields.extend({ id: z.string() }).parse(Object.fromEntries(form));
  const r = await db.risk.findUniqueOrThrow({ where: { id: v.id } });
  const { program, may, user } = await programAction(r.programId);
  if (!may.risk.edit) throw new Error("Not allowed");
  const { id, ...rest } = withSeverity(v);
  const closing = /^clos/i.test(rest.status) && !/^clos/i.test(r.status);
  await db.risk.update({ where: { id }, data: { ...rest, ...(closing ? { closedOn: new Date() } : /^clos/i.test(rest.status) ? {} : { closedOn: null }) } });
  if (rest.status !== r.status) await logNote({ programId: r.programId, entity: "RISK", entityId: r.id, userId: user.id, kind: "STATUS", text: `Status ${r.status} → ${rest.status}.` });
  revalidatePath(page(program.code, "risks"));
  back(page(program.code, "risks", r.id), { ok: "Saved." });
}

export async function importRisks(form: FormData) {
  const { program, user, rows, to } = await importRows(form, "risks", RISK_COLUMNS, (m) => m.risk.edit);
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const due = date(r.due);
    if (r.due && !due) { errors.push(`Row ${i + 2}: date not understood`); continue; }
    const l = r.likelihood ? Math.min(5, Math.max(1, Math.round(Number(r.likelihood)) || 3)) : null;
    const im = r.impactScore ? Math.min(5, Math.max(1, Math.round(Number(r.impactScore)) || 3)) : null;
    const data = {
      title: r.title.slice(0, 500), area: r.area || null, module: r.module || null, likelihood: l, impactScore: im,
      severity: l && im ? severityOf(l, im) : r.severity || "Medium", impact: r.impact || null, mitigation: r.mitigation || null,
      ownerName: r.owner || null, dueDate: due, status: r.status || "Open",
    };
    const ex = r.ref ? await db.risk.findFirst({ where: { programId: program.id, ref: r.ref } }) : null;
    if (r.ref && !ex) { errors.push(`Row ${i + 2}: ${r.ref} not found`); continue; }
    if (ex) { await db.risk.update({ where: { id: ex.id }, data }); updated++; }
    else { await db.$transaction(async (tx) => tx.risk.create({ data: { id: `RSK-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, program.id, "RSK"), programId: program.id, ...data } })); added++; }
  }
  await audit("RISKS_IMPORTED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated } });
  revalidatePath(to);
  done(to, "risks", added, updated, errors);
}

// ---------------------------------------------------------------- open items and decisions
const ItemFields = z.object({
  kind: z.enum(["OPEN_ITEM", "DECISION"]), title: z.string().trim().min(1).max(500), area: opt, impact: opt, owner: opt,
  neededBy: opt, dueDate: isoOpt, linkedGapCode: opt, status: z.string().trim().min(1).max(40).default("Open"),
});

export async function createOpenItem(form: FormData) {
  const v = ItemFields.extend({ programId: z.string() }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.decision.edit) throw new Error("Not allowed");
  const { programId, ...rest } = v;
  const o = await db.$transaction(async (tx) => tx.openItem.create({ data: { id: `OI-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, programId, "DEC"), programId, ...rest } }));
  await logNote({ programId, entity: "OPEN_ITEM", entityId: o.id, userId: user.id, kind: "STATUS", text: "Raised." });
  revalidatePath(page(program.code, "decisions"));
  back(page(program.code, "decisions", o.id), { ok: `${o.ref} raised.` });
}

export async function updateOpenItem(form: FormData) {
  const v = ItemFields.extend({ id: z.string() }).parse(Object.fromEntries(form));
  const o = await db.openItem.findUniqueOrThrow({ where: { id: v.id } });
  const { program, may, user } = await programAction(o.programId);
  if (!may.decision.edit) throw new Error("Not allowed");
  const { id, ...rest } = v;
  await db.openItem.update({ where: { id }, data: rest });
  if (rest.status !== o.status) await logNote({ programId: o.programId, entity: "OPEN_ITEM", entityId: o.id, userId: user.id, kind: "STATUS", text: `Status ${o.status} → ${rest.status}.` });
  back(page(program.code, "decisions", o.id), { ok: "Saved." });
}

/** Records the decision: text, who decided, when; the item becomes a Decision with status Decided. */
export async function recordDecision(form: FormData) {
  const v = z.object({ id: z.string(), decision: z.string().trim().min(1).max(2000), decidedBy: z.string().trim().min(1).max(120), decidedOn: isoOpt }).parse(Object.fromEntries(form));
  const o = await db.openItem.findUniqueOrThrow({ where: { id: v.id } });
  const { program, may, user } = await programAction(o.programId);
  if (!may.decision.edit) throw new Error("Not allowed");
  const decidedOn = v.decidedOn ?? new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  await db.$transaction(async (tx) => {
    await tx.openItem.update({ where: { id: o.id }, data: { kind: "DECISION", decision: v.decision, decidedBy: v.decidedBy, decidedOn, status: "Decided" } });
    await logNote({ programId: o.programId, entity: "OPEN_ITEM", entityId: o.id, userId: user.id, kind: "STATUS", text: `Decided by ${v.decidedBy}: ${v.decision}` }, tx);
  });
  await audit("DECISION_RECORDED", { userId: user.id, entity: "OpenItem", entityId: o.id, detail: { ref: o.ref } });
  revalidatePath(page(program.code, "decisions"));
  back(page(program.code, "decisions", o.id), { ok: "Decision recorded." });
}

export async function importOpenItems(form: FormData) {
  const { program, user, rows, to } = await importRows(form, "decisions", DECISION_COLUMNS, (m) => m.decision.edit);
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const decidedOn = date(r.decidedOn);
    if (r.decidedOn && !decidedOn) { errors.push(`Row ${i + 2}: Decided On not understood`); continue; }
    const kind = /decision/i.test(r.kind) || r.decision ? "DECISION" : "OPEN_ITEM";
    const data = {
      kind, title: r.title.slice(0, 500), area: r.area || null, impact: r.impact || null, owner: r.owner || null, neededBy: r.neededBy || null,
      dueDate: date(r.neededBy), linkedGapCode: r.gap || null, decision: r.decision || null, decidedBy: r.decidedBy || null, decidedOn,
      status: r.status || (r.decision ? "Decided" : "Open"),
    };
    const ex = r.ref ? await db.openItem.findFirst({ where: { programId: program.id, OR: [{ ref: r.ref }, { id: r.ref }] } }) : null;
    if (r.ref && !ex) { errors.push(`Row ${i + 2}: ${r.ref} not found`); continue; }
    if (ex) { await db.openItem.update({ where: { id: ex.id }, data }); updated++; }
    else { await db.$transaction(async (tx) => tx.openItem.create({ data: { id: `OI-${randomUUID().slice(0, 8)}`, ref: await nextRef(tx, program.id, "DEC"), programId: program.id, ...data } })); added++; }
  }
  await audit("OPEN_ITEMS_IMPORTED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated } });
  revalidatePath(to);
  done(to, "items", added, updated, errors);
}

// ---------------------------------------------------------------- deliverables
const DelFields = z.object({ title: z.string().trim().min(1).max(500), milestoneId: opt, ownerName: opt, due: isoOpt, buildStatus: opt, planLink: opt });

async function milestoneStream(programId: string, milestoneId: string | null) {
  if (!milestoneId) return null;
  const m = await db.milestone.findUnique({ where: { id: milestoneId } });
  if (!m || m.programId !== programId) throw new Error("Milestone not found");
  return m.streamId;
}
async function loadDel(id: string) {
  const d = await db.deliverable.findUniqueOrThrow({ where: { id }, include: { stream: true } });
  const programId = d.programId ?? d.stream?.programId;
  if (!programId) throw new Error("Deliverable has no program");
  return { d, ...(await programAction(programId)) };
}

export async function createDeliverable(form: FormData) {
  const v = DelFields.extend({ programId: z.string() }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.deliverable.edit) throw new Error("Not allowed");
  const streamId = await milestoneStream(program.id, v.milestoneId);
  const { programId, ...rest } = v;
  const d = await db.deliverable.create({ data: { id: `DLV-${randomUUID().slice(0, 8)}`, programId, streamId, ...rest, buildStatus: rest.buildStatus ?? "Not Started" } });
  await logNote({ programId, entity: "DELIVERABLE", entityId: d.id, userId: user.id, kind: "STATUS", text: "Created." });
  revalidatePath(page(program.code, "deliverables"));
  back(page(program.code, "deliverables", d.id), { ok: "Deliverable added." });
}

export async function updateDeliverable(form: FormData) {
  const v = DelFields.extend({ id: z.string() }).parse(Object.fromEntries(form));
  const { d, program, may, user } = await loadDel(v.id);
  if (!may.deliverable.edit) throw new Error("Not allowed");
  const streamId = (await milestoneStream(program.id, v.milestoneId)) ?? d.streamId;
  const { id, ...rest } = v;
  await db.deliverable.update({ where: { id }, data: { ...rest, streamId, programId: program.id } });
  if (rest.buildStatus !== d.buildStatus) await logNote({ programId: program.id, entity: "DELIVERABLE", entityId: d.id, userId: user.id, kind: "STATUS", text: `Build status ${d.buildStatus ?? "–"} → ${rest.buildStatus ?? "–"}.` });
  back(page(program.code, "deliverables", d.id), { ok: "Saved." });
}

/** Customer sign-off of a deliverable (Accepted / Rejected), or withdrawing it. */
export async function signOffDeliverable(form: FormData) {
  const v = z.object({ id: z.string(), decision: z.enum(["Accepted", "Rejected", "Withdraw"]), comment: opt }).parse(Object.fromEntries(form));
  const { d, program, may, user } = await loadDel(v.id);
  if (!may.deliverable.approve) throw new Error("Not allowed");
  if (v.decision === "Rejected" && !v.comment) back(page(program.code, "deliverables", d.id), { e: "Say why it is rejected." });
  const withdraw = v.decision === "Withdraw";
  await db.$transaction(async (tx) => {
    await tx.deliverable.update({ where: { id: d.id }, data: withdraw ? { customerSignoff: null, signedOffById: null, signedOffAt: null } : { customerSignoff: v.decision, signedOffById: user.id, signedOffAt: new Date() } });
    await logNote({ programId: program.id, entity: "DELIVERABLE", entityId: d.id, userId: user.id, kind: "SIGNOFF", text: `${withdraw ? "Sign-off withdrawn" : v.decision}${may.customer || withdraw ? "" : " (recorded on behalf of the customer)"}${v.comment ? `: ${v.comment}` : "."}` }, tx);
  });
  await audit("DELIVERABLE_SIGNOFF", { userId: user.id, entity: "Deliverable", entityId: d.id, detail: { decision: v.decision } });
  revalidatePath(page(program.code, "deliverables"));
  back(page(program.code, "deliverables", d.id), { ok: withdraw ? "Sign-off withdrawn." : `Marked ${v.decision}.` });
}

export async function uploadEvidence(form: FormData) {
  const id = z.string().parse(form.get("id"));
  const { d, program, may, user } = await loadDel(id);
  if (!may.deliverable.edit) throw new Error("Not allowed");
  const file = form.get("file");
  const err = checkUpload(file);
  if (err) back(page(program.code, "deliverables", d.id), { e: err });
  const r = await saveDocument({
    programId: program.id, userId: user.id, file: file as File, documentId: d.evidenceDocId,
    folderId: d.evidenceDocId ? null : await ensureFolder(program.id, "PROJECT", ["Deliverables"]),
    title: `Evidence · ${d.title}`.slice(0, 200), kind: "EVIDENCE", linkedType: "DELIVERABLE", linkedId: d.id,
    after: (tx, docId) => tx.deliverable.update({ where: { id: d.id }, data: { evidenceDocId: docId } }),
  });
  await logNote({ programId: program.id, entity: "DELIVERABLE", entityId: d.id, userId: user.id, kind: "LINK", text: `Evidence uploaded (v${r.version}).` });
  back(page(program.code, "deliverables", d.id), { ok: `Evidence v${r.version} uploaded.` });
}

export async function importDeliverables(form: FormData) {
  const { program, user, rows, to } = await importRows(form, "deliverables", DELIVERABLE_COLUMNS, (m) => m.deliverable.edit);
  const milestones = await db.milestone.findMany({ where: { programId: program.id }, include: { stream: true } });
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const due = date(r.due);
    if (r.due && !due) { errors.push(`Row ${i + 2}: date not understood`); continue; }
    const ms = r.milestone ? milestones.find((m) => m.ref === r.milestone)
      ?? milestones.find((m) => m.code === r.milestone && (!r.stream || m.stream?.name.toLowerCase() === r.stream.toLowerCase())) : null;
    if (r.milestone && !ms) { errors.push(`Row ${i + 2}: milestone "${r.milestone}" not found`); continue; }
    const data = { title: r.title.slice(0, 500), milestoneId: ms?.id ?? null, streamId: ms?.streamId ?? null, ownerName: r.owner || null, due, buildStatus: r.buildStatus || "Not Started", planLink: r.planLink || null, programId: program.id };
    const ex = r.id ? await db.deliverable.findFirst({ where: { id: r.id, OR: [{ programId: program.id }, { stream: { programId: program.id } }] } }) : null;
    if (r.id && !ex) { errors.push(`Row ${i + 2}: ${r.id} not found`); continue; }
    if (ex) { await db.deliverable.update({ where: { id: ex.id }, data }); updated++; }
    else { await db.deliverable.create({ data: { id: `DLV-${randomUUID().slice(0, 8)}`, ...data } }); added++; }
  }
  await audit("DELIVERABLES_IMPORTED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated } });
  revalidatePath(to);
  done(to, "deliverables", added, updated, errors);
}

// ---------------------------------------------------------------- scope
const ScopeFields = z.object({
  moduleId: z.string(), processArea: opt, processCode: opt, title: z.string().trim().min(1).max(500), detail: opt, type: opt, ownerName: opt,
  source: z.enum(["CONTRACT", "ADD_IN"]), status: z.enum(["OPEN", "CLOSED"]),
});
async function checkModule(programId: string, moduleId: string) {
  const m = await db.module.findUnique({ where: { id: moduleId }, include: { stream: true } });
  if (!m || m.stream.programId !== programId) throw new Error("Module not found");
}

export async function saveScopeItem(form: FormData) {
  const v = ScopeFields.extend({ programId: z.string(), id: opt }).parse(Object.fromEntries(form));
  const { program, may, user } = await programAction(v.programId);
  if (!may.scope.edit) throw new Error("Not allowed");
  await checkModule(program.id, v.moduleId);
  const { programId, id, ...data } = v;
  if (id) {
    const ex = await db.scopeItem.findUniqueOrThrow({ where: { id }, include: { module: { include: { stream: true } } } });
    if (ex.module.stream.programId !== programId) throw new Error("Not allowed");
    await db.scopeItem.update({ where: { id }, data });
  } else await db.scopeItem.create({ data: { id: `SC-${randomUUID().slice(0, 8)}`, ...data } });
  await audit(id ? "SCOPE_UPDATED" : "SCOPE_ADDED", { userId: user.id, entity: "ScopeItem", entityId: id ?? undefined, detail: { title: data.title, source: data.source } });
  revalidatePath(page(program.code, "scope"));
  back(page(program.code, "scope"), { ok: id ? "Scope item saved." : "Scope item added." });
}

export async function importScope(form: FormData) {
  const { program, user, rows, to } = await importRows(form, "scope", SCOPE_COLUMNS, (m) => m.scope.edit);
  const modules = await db.module.findMany({ where: { stream: { programId: program.id } } });
  const errors: string[] = [];
  let added = 0, updated = 0;
  for (const [i, r] of rows.entries()) {
    const mod = modules.find((m) => m.code.toLowerCase() === r.module.toLowerCase());
    if (!mod) { errors.push(`Row ${i + 2}: module "${r.module}" not found`); continue; }
    const data = {
      moduleId: mod.id, processArea: r.processArea || null, processCode: r.processCode || null, title: r.title.slice(0, 500), detail: r.detail || null,
      type: r.type || null, ownerName: r.owner || null, source: /add/i.test(r.source) ? "ADD_IN" : "CONTRACT", status: /clos/i.test(r.status) ? "CLOSED" : "OPEN",
    };
    const ex = r.id ? await db.scopeItem.findFirst({ where: { id: r.id, module: { stream: { programId: program.id } } } }) : null;
    if (r.id && !ex) { errors.push(`Row ${i + 2}: ${r.id} not found`); continue; }
    if (ex) { await db.scopeItem.update({ where: { id: ex.id }, data }); updated++; }
    else { await db.scopeItem.create({ data: { id: `SC-${randomUUID().slice(0, 8)}`, ...data } }); added++; }
  }
  await audit("SCOPE_IMPORTED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated } });
  revalidatePath(to);
  done(to, "scope items", added, updated, errors);
}
