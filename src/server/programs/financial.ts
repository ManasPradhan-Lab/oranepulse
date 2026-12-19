"use server";
// Program setup › Financial: contract value, budget, payment model and terms, and the billing schedule (BillingEvent).
// Money edits need P&L edit rights in the program (Admin, Portfolio and Program Manager); everything is logged.
// Creating the schedule only replaces lines still PLANNED; invoiced and paid lines are never touched.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canEdit, canManageProgram, canSeeMoney, roleIn } from "@/lib/permissions";
import { getSetting, setSetting, settingDef } from "@/lib/settings";
import { parseAmount } from "@/lib/insight/csv";
import { formatDate, isoDate, parseDateInput } from "@/lib/dates";
import { planBilling, type PaymentModel } from "@/lib/billingPlan";

async function moneyManager(form: FormData) {
  const code = String(form.get("program") ?? "");
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) throw new Error("Program not found");
  const role = roleIn(user, program.id);
  if (!role || !canManageProgram(role) || !canSeeMoney(role) || !canEdit(role, "PNL")) throw new Error("Only Admin, the Portfolio Manager or the Program Manager can change the program's financials.");
  const mode = form.get("mode") === "wizard" ? "&mode=wizard" : form.get("mode") === "tabs" ? "&mode=tabs" : "";
  const back = (q = ""): never => {
    revalidatePath(`/programs/${code}/setup`);
    revalidatePath(`/pnl/${code}`);
    redirect(`/programs/${encodeURIComponent(code)}/setup?step=financial${mode}${q ? `&${q}` : ""}`);
  };
  const fail = (e: string): never => back(`e=${encodeURIComponent(e)}`);
  return { user, program, back, fail };
}

const PAY_KEYS = ["finance.paymentModel", "finance.advancePct", "finance.retentionPct", "finance.paymentTermsDays", "finance.oneTimeOn", "finance.oneTimeDate"] as const;

/** Contract value, budget, target margin and the payment model with its terms. */
export async function saveFinancial(form: FormData) {
  const { user, program, back, fail } = await moneyManager(form);
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const cv = s("contractValue") ? parseAmount(s("contractValue")) : null;
  const bc = s("budgetCost") ? parseAmount(s("budgetCost")) : null;
  if ((s("contractValue") && cv == null) || (s("budgetCost") && bc == null)) fail("Amounts must be numbers, e.g. 4500000 or 4.5M.");
  const margin = s("targetMarginPct") === "" ? 25 : Number(s("targetMarginPct"));
  if (!Number.isFinite(margin) || margin < -100 || margin > 100) fail("Target margin must be between -100 and 100%.");
  if (s("finance.oneTimeDate")) {
    const d = parseDateInput(s("finance.oneTimeDate"));
    if (!d) fail("One-time payment date not understood. Try DDMM, e.g. 3103.");
    form.set("finance.oneTimeDate", isoDate(d!));
  }
  const fin = await db.programFinance.findUnique({ where: { programId: program.id } });
  const diffs: string[] = [];
  const num = (v: unknown) => (v == null ? null : Number(v));
  if (num(program.contractValue) !== cv) diffs.push(`contract value ${num(program.contractValue)?.toLocaleString() ?? "blank"} → ${cv?.toLocaleString() ?? "blank"}`);
  if (num(fin?.budgetCost) !== bc) diffs.push(`budget cost ${num(fin?.budgetCost)?.toLocaleString() ?? "blank"} → ${bc?.toLocaleString() ?? "blank"}`);
  if ((fin?.targetMarginPct ?? 25) !== margin) diffs.push(`target margin ${fin?.targetMarginPct ?? 25}% → ${margin}%`);
  try {
    for (const key of PAY_KEYS) {
      const raw = form.get(key);
      if (raw == null) continue;
      const before = await getSetting(program.id, key);
      if (String(raw) === "" && settingDef(key)!.type === "number") continue;
      const v = await setSetting(program.id, key, raw, user.id);
      if (v !== before) diffs.push(`${settingDef(key)!.label.toLowerCase()} ${String(before) || "blank"} → ${String(v) || "blank"}`);
    }
  } catch (e) {
    fail(e instanceof Error ? e.message : "Could not save.");
  }
  await db.program.update({ where: { id: program.id }, data: { contractValue: cv } });
  await db.programFinance.upsert({ where: { programId: program.id }, update: { budgetCost: bc, targetMarginPct: margin }, create: { programId: program.id, budgetCost: bc, targetMarginPct: margin } });
  if (diffs.length) await audit("FINANCE_UPDATED", { userId: user.id, entity: "Program", entityId: program.id, programId: program.id, ref: String(program.number), summary: `changed financials: ${diffs.join(", ")}`.slice(0, 1000) });
  back(`fsaved=${diffs.length}`);
}

/** Builds the billing schedule from the payment model and replaces the lines that are still Planned. */
export async function createBillingPlan(form: FormData) {
  const { user, program, back, fail } = await moneyManager(form);
  const model = (await getSetting(program.id, "finance.paymentModel")) as PaymentModel;
  const oneTimeDate = await getSetting(program.id, "finance.oneTimeDate");
  const [ms, existing] = await Promise.all([
    db.milestone.findMany({ where: { programId: program.id }, orderBy: [{ due: "asc" }, { code: "asc" }] }),
    db.billingEvent.findMany({ where: { programId: program.id } }),
  ]);
  // invoiced or paid lines stay; a milestone that already has one is not billed again
  const done = existing.filter((b) => b.status !== "PLANNED");
  const plan = planBilling({
    billedMilestoneIds: done.map((b) => b.milestoneId).filter((x): x is string => !!x),
    model, contractValue: program.contractValue == null ? null : Number(program.contractValue), start: program.start, end: program.end,
    milestones: ms.map((m) => ({ id: m.id, code: m.code, ref: m.ref, name: m.name, due: m.due, value: m.value == null ? null : Number(m.value), weightPct: m.weightPct })),
    advancePct: await getSetting(program.id, "finance.advancePct"), retentionPct: await getSetting(program.id, "finance.retentionPct"),
    termsDays: await getSetting(program.id, "finance.paymentTermsDays"), oneTimeOn: (await getSetting(program.id, "finance.oneTimeOn")) as "START" | "END" | "DATE",
    oneTimeDate: oneTimeDate ? new Date(`${oneTimeDate}T00:00:00Z`) : null,
  });
  if (!plan.lines.length) fail(plan.warnings[0] ?? "Nothing to schedule for this payment model.");
  const lines = plan.lines;
  const planned = existing.filter((b) => b.status === "PLANNED");
  await db.$transaction([
    db.billingEvent.deleteMany({ where: { programId: program.id, status: "PLANNED" } }),
    db.billingEvent.createMany({ data: lines.map((l) => ({ programId: program.id, label: l.label, due: l.due, amount: l.amount, milestoneId: l.milestoneId, status: "PLANNED" })) }),
  ]);
  await audit("BILLING_PLAN_CREATED", {
    userId: user.id, entity: "Program", entityId: program.id, programId: program.id, ref: String(program.number),
    summary: `created the billing schedule (${model}): ${lines.length} planned payments, total ${lines.reduce((s, l) => s + l.amount, 0).toLocaleString()} ${program.currency}${planned.length ? `, replacing ${planned.length} planned` : ""}${done.length ? `; ${done.length} invoiced or paid kept` : ""}`,
  });
  back(`planned=${lines.length}`);
}

/** Custom schedule: one payment line by hand. */
export async function addPaymentLine(form: FormData) {
  const { user, program, back, fail } = await moneyManager(form);
  const label = String(form.get("label") ?? "").trim();
  const due = parseDateInput(String(form.get("due") ?? ""));
  const amount = parseAmount(String(form.get("amount") ?? ""));
  const milestoneId = String(form.get("milestoneId") ?? "") || null;
  if (label.length < 2) fail("Enter what the payment is for.");
  if (!due) fail("Due date not understood. Try DDMM, e.g. 3103.");
  if (amount == null || amount <= 0) fail("Amount must be a positive number.");
  if (milestoneId && !(await db.milestone.findFirst({ where: { id: milestoneId, programId: program.id } }))) fail("Milestone not found.");
  const b = await db.billingEvent.create({ data: { programId: program.id, label, due: due!, amount: amount!, milestoneId } });
  await audit("BILLING_ADDED", { userId: user.id, entity: "BillingEvent", entityId: b.id, programId: program.id, ref: String(program.number), summary: `added payment "${label}" ${amount!.toLocaleString()} ${program.currency} due ${formatDate(due!)}` });
  back();
}

/** Removes a payment line that is still Planned (invoiced and paid lines are changed on the P&L page). */
export async function removePaymentLine(form: FormData) {
  const { user, program, back, fail } = await moneyManager(form);
  const id = String(form.get("id") ?? "");
  const b = await db.billingEvent.findFirst({ where: { id, programId: program.id } });
  if (!b) fail("Payment line not found.");
  if (b!.status !== "PLANNED") fail("Only planned lines can be removed here. Invoiced and paid lines are on the P&L page.");
  await db.billingEvent.delete({ where: { id } });
  await audit("BILLING_DELETED", { userId: user.id, entity: "BillingEvent", entityId: id, programId: program.id, ref: String(program.number), summary: `removed planned payment "${b!.label}" ${Number(b!.amount).toLocaleString()} ${program.currency}` });
  back();
}
