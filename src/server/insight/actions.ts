"use server";
// P&L edits: billing plan, cost lines, budget and contract value, CSV imports, progress snapshots, favorites,
// quick links and sticky notes. Money changes need PNL edit rights in the program (Admin, Portfolio and Program Manager).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { roleIn, canEdit, canSeeMoney } from "@/lib/permissions";
import { rollup } from "@/lib/progress";
import { parseDateInput } from "@/lib/dates";
import { parseCsv, records, parseAmount, parseMonth, COST_CATEGORIES } from "@/lib/insight/csv";
import { utcDay } from "@/lib/insight/finance";

async function moneyEditor(user: CurrentUser, code: string) {
  const p = await db.program.findUnique({ where: { code } });
  const r = p ? roleIn(user, p.id) : null;
  if (!p || !r || !canSeeMoney(r) || !canEdit(r, "PNL")) throw new Error("Not allowed");
  return p;
}
const back = (code: string, msg: string, ok = false): never => redirect(`/pnl/${encodeURIComponent(code)}?${ok ? "ok" : "e"}=${encodeURIComponent(msg)}`);
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((s) => new Date(s + "T00:00:00Z"));
const isoOpt = z.union([z.literal(""), iso]).optional().transform((v) => (v ? v : null));
const STATUS = z.enum(["PLANNED", "INVOICED", "PAID"]);

export async function addBilling(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), label: z.string().trim().min(2).max(200), due: iso, amount: z.coerce.number().positive(), milestoneId: z.string().optional(), status: STATUS.default("PLANNED") }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  const ms = v.milestoneId ? await db.milestone.findFirst({ where: { id: v.milestoneId, programId: p.id } }) : null;
  const b = await db.billingEvent.create({ data: { programId: p.id, label: v.label, due: v.due, amount: v.amount, status: v.status, milestoneId: ms?.id ?? null } });
  await audit("BILLING_ADDED", { userId: user.id, entity: "BillingEvent", entityId: b.id, detail: { program: p.code, amount: v.amount } });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Billing line added.", true);
}

export async function setBillingStatus(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), id: z.string(), status: STATUS, invoiceNo: z.string().trim().max(60).optional(), on: isoOpt }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  const b = await db.billingEvent.findFirst({ where: { id: v.id, programId: p.id } });
  if (!b) throw new Error("Not found");
  const on = v.on ?? utcDay(new Date());
  await db.billingEvent.update({
    where: { id: b.id },
    data: {
      status: v.status, invoiceNo: v.invoiceNo || b.invoiceNo,
      invoicedOn: v.status === "PLANNED" ? null : v.status === "INVOICED" ? on : b.invoicedOn ?? on,
      paidOn: v.status === "PAID" ? on : null,
    },
  });
  await audit("BILLING_STATUS", { userId: user.id, entity: "BillingEvent", entityId: b.id, detail: { from: b.status, to: v.status } });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Billing status saved.", true);
}

export async function deleteBilling(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), id: z.string() }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  await db.billingEvent.deleteMany({ where: { id: v.id, programId: p.id } });
  await audit("BILLING_DELETED", { userId: user.id, entity: "BillingEvent", entityId: v.id });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Billing line removed.", true);
}

export async function addCost(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), month: z.string(), category: z.enum(COST_CATEGORIES as [string, ...string[]]), label: z.string().trim().max(200).optional(), amount: z.coerce.number() }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  const month = parseMonth(v.month);
  if (!month) back(p.code, `"${v.month}" is not a month. Try Dec 2026 or 2026-12.`);
  const c = await db.costLine.create({ data: { programId: p.id, month: month!, category: v.category, label: v.label || null, amount: v.amount } });
  await audit("COST_ADDED", { userId: user.id, entity: "CostLine", entityId: c.id, detail: { program: p.code, amount: v.amount } });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Cost line added.", true);
}

export async function deleteCost(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), id: z.string() }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  await db.costLine.deleteMany({ where: { id: v.id, programId: p.id } });
  await audit("COST_DELETED", { userId: user.id, entity: "CostLine", entityId: v.id });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Cost line removed.", true);
}

export async function saveFinance(form: FormData) {
  const user = await requireUser();
  const v = z.object({ code: z.string(), contractValue: z.string(), budgetCost: z.string(), targetMarginPct: z.coerce.number().min(-100).max(100), currency: z.string().regex(/^[A-Z]{3}$/) }).parse(Object.fromEntries(form));
  const p = await moneyEditor(user, v.code);
  const cv = v.contractValue.trim() ? parseAmount(v.contractValue) : null;
  const bc = v.budgetCost.trim() ? parseAmount(v.budgetCost) : null;
  if ((v.contractValue.trim() && cv == null) || (v.budgetCost.trim() && bc == null)) back(p.code, "Amounts must be numbers, e.g. 4500000 or 4.5M.");
  await db.program.update({ where: { id: p.id }, data: { contractValue: cv, currency: v.currency } });
  await db.programFinance.upsert({ where: { programId: p.id }, update: { budgetCost: bc, targetMarginPct: v.targetMarginPct }, create: { programId: p.id, budgetCost: bc, targetMarginPct: v.targetMarginPct } });
  await audit("FINANCE_SAVED", { userId: user.id, entity: "Program", entityId: p.id, detail: { contractValue: cv, budgetCost: bc, target: v.targetMarginPct } });
  revalidatePath(`/pnl/${p.code}`);
  back(p.code, "Contract value and budget saved.", true);
}

/** CSV import. Validates every row first; imports nothing if any row is wrong, and says which lines. */
export async function importFinance(form: FormData) {
  const user = await requireUser();
  const code = String(form.get("code"));
  const kind = String(form.get("kind"));
  const mode = String(form.get("mode") ?? "append");
  const p = await moneyEditor(user, code);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) back(code, "Choose a CSV file first.");
  if ((file as File).size > 2_000_000) back(code, "That file is over 2 MB.");
  const rows = records(parseCsv(await (file as File).text()));
  if (!rows.length) back(code, "The file has no rows under the header.");
  const errs: string[] = [];
  if (kind === "billing") {
    const ms = await db.milestone.findMany({ where: { programId: p.id } });
    const data = rows.map((r) => {
      const due = parseDateInput(r.get("due"));
      const amount = parseAmount(r.get("amount"));
      const st = (r.get("status") || "Planned").toUpperCase();
      const m = r.get("milestone");
      const mid = m ? ms.find((x) => x.code.toLowerCase() === m.toLowerCase() || x.ref?.toLowerCase() === m.toLowerCase())?.id : null;
      if (!r.get("label")) errs.push(`line ${r.line}: Label is empty`);
      if (!due) errs.push(`line ${r.line}: Due "${r.get("due")}" is not a date`);
      if (amount == null) errs.push(`line ${r.line}: Amount "${r.get("amount")}" is not a number`);
      if (!["PLANNED", "INVOICED", "PAID"].includes(st)) errs.push(`line ${r.line}: Status must be Planned, Invoiced or Paid`);
      if (m && !mid) errs.push(`line ${r.line}: no milestone "${m}" in ${p.code}`);
      const io = r.get("invoicedon") ? parseDateInput(r.get("invoicedon")) : null;
      const po = r.get("paidon") ? parseDateInput(r.get("paidon")) : null;
      return { programId: p.id, label: r.get("label"), due: due!, amount: amount ?? 0, status: st, milestoneId: mid ?? null, invoiceNo: r.get("invoiceno") || null, invoicedOn: io, paidOn: po };
    });
    if (errs.length) back(code, `Nothing imported. ${errs.slice(0, 6).join("; ")}${errs.length > 6 ? ` and ${errs.length - 6} more` : ""}.`);
    await db.$transaction([...(mode === "replace" ? [db.billingEvent.deleteMany({ where: { programId: p.id } })] : []), db.billingEvent.createMany({ data })]);
    await audit("BILLING_IMPORTED", { userId: user.id, entity: "Program", entityId: p.id, detail: { rows: data.length, mode } });
    revalidatePath(`/pnl/${p.code}`);
    back(code, `${data.length} billing lines imported.`, true);
  }
  const data = rows.map((r) => {
    const month = parseMonth(r.get("month"));
    const amount = parseAmount(r.get("amount"));
    const cat = (r.get("category") || "OTHER").toUpperCase();
    if (!month) errs.push(`line ${r.line}: Month "${r.get("month")}" is not a month`);
    if (amount == null) errs.push(`line ${r.line}: Amount "${r.get("amount")}" is not a number`);
    if (!COST_CATEGORIES.includes(cat)) errs.push(`line ${r.line}: Category must be one of ${COST_CATEGORIES.join(", ")}`);
    return { programId: p.id, month: month!, category: cat, label: r.get("label") || null, amount: amount ?? 0 };
  });
  if (errs.length) back(code, `Nothing imported. ${errs.slice(0, 6).join("; ")}${errs.length > 6 ? ` and ${errs.length - 6} more` : ""}.`);
  await db.$transaction([...(mode === "replace" ? [db.costLine.deleteMany({ where: { programId: p.id } })] : []), db.costLine.createMany({ data })]);
  await audit("COST_IMPORTED", { userId: user.id, entity: "Program", entityId: p.id, detail: { rows: data.length, mode } });
  revalidatePath(`/pnl/${p.code}`);
  back(code, `${data.length} cost lines imported.`, true);
}

/** Saves this week's actual vs expected for the S-curve history. One per program per day (re-running replaces it). */
export async function recordSnapshot(form: FormData) {
  const user = await requireUser();
  const code = String(form.get("code"));
  const p = await db.program.findUnique({ where: { code } });
  const r = p ? roleIn(user, p.id) : null;
  if (!p || !r || !canEdit(r, "PLAN")) throw new Error("Not allowed");
  const asOf = utcDay(p.reportDate ?? new Date());
  const tasks = await db.task.findMany({ where: { module: { stream: { programId: p.id } } }, select: { kind: true, plannedStart: true, plannedEnd: true, pctComplete: true } });
  const x = rollup(tasks, asOf);
  await db.progressSnapshot.upsert({ where: { programId_asOf: { programId: p.id, asOf } }, update: { actualPct: x.actual, expectedPct: x.expected }, create: { programId: p.id, asOf, actualPct: x.actual, expectedPct: x.expected } });
  revalidatePath("/dashboards");
  redirect(`/dashboards/program?p=${encodeURIComponent(code)}`);
}

// ---------------------------------------------------------------- favorites, quick links, sticky notes (personal)
const safePath = z.string().max(300).regex(/^\/(?!\/)[^\s]*$/); // same-site paths only

export async function toggleFavorite(path: string, label: string) {
  const user = await requireUser();
  const p = safePath.parse(path);
  const l = z.string().trim().min(1).max(80).parse(label);
  const f = await db.favorite.findUnique({ where: { userId_path: { userId: user.id, path: p } } });
  if (f) await db.favorite.delete({ where: { id: f.id } });
  else await db.favorite.create({ data: { userId: user.id, path: p, label: l } });
  revalidatePath("/", "layout");
  return !f;
}

export async function removeFavorite(id: string) {
  const user = await requireUser();
  await db.favorite.deleteMany({ where: { id, userId: user.id } });
  revalidatePath("/", "layout");
}

const httpsUrl = z.string().trim().max(500).url().refine((u) => new URL(u).protocol === "https:", "Links must start with https://");

/** Personal link, or a program link (shared) when programId is given and the user may edit it. */
export async function addQuickLink(input: { label: string; url: string; programId?: string | null }) {
  const user = await requireUser();
  const label = z.string().trim().min(1).max(80).parse(input.label);
  const url = httpsUrl.safeParse(input.url);
  if (!url.success) return { error: "Links must be full https:// addresses." };
  if (input.programId) {
    const r = roleIn(user, input.programId);
    if (!r || !["ADMIN", "PROGRAM_MGR", "PORTFOLIO_MGR"].includes(r)) return { error: "Only Admin, Portfolio and Program Managers change program links." };
    await db.quickLink.create({ data: { programId: input.programId, label, url: url.data } });
  } else await db.quickLink.create({ data: { userId: user.id, label, url: url.data } });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeQuickLink(id: string) {
  const user = await requireUser();
  const l = await db.quickLink.findUnique({ where: { id } });
  if (!l) return;
  if (l.userId === user.id) await db.quickLink.delete({ where: { id } });
  else if (l.programId) {
    const r = roleIn(user, l.programId);
    if (r && ["ADMIN", "PROGRAM_MGR", "PORTFOLIO_MGR"].includes(r)) await db.quickLink.delete({ where: { id } });
  }
  revalidatePath("/", "layout");
}

export async function addNote(input: { text: string; color: string; page: string }) {
  const user = await requireUser();
  const text = z.string().trim().min(1).max(2000).parse(input.text);
  const color = z.enum(["y", "b", "g", "p"]).catch("y").parse(input.color);
  const page = z.string().max(300).catch("").parse(input.page);
  const n = await db.stickyNote.create({ data: { userId: user.id, text, color, page: page || null } });
  return { id: n.id, text: n.text, color: n.color, page: n.page, createdAt: n.createdAt.toISOString() };
}

export async function deleteNote(id: string) {
  const user = await requireUser();
  await db.stickyNote.deleteMany({ where: { id, userId: user.id } });
}
