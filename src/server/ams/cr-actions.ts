"use server";
// Change Board actions. The allowed moves come from crActions() for the user's role in the CR's program, so the
// buttons on the screen and the server agree. Financial hooks run in the same transaction as the stage change.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { canOpenProgram, canSeeMoney, isCustomer, roleIn } from "@/lib/permissions";
import { canAssessCr, canRaiseCr, crActions, STAGE_LABEL, type Stage } from "./change-board";
import { crInclude, factsOf, limitsOf, totalsOf } from "./cr-data";
import { fmtMoney } from "./money";

const back = (path: string, e: string): never => redirect(`${path}?e=${encodeURIComponent(e)}`);

async function load(id: string) {
  const user = await requireUser();
  const c = await db.changeRequest.findUnique({ where: { id }, include: crInclude });
  if (!c || !canOpenProgram(user, c.programId)) throw new Error("Change request not found");
  const role = roleIn(user, c.programId);
  if (!role) throw new Error("Not allowed");
  return { user, c, role, path: `/change-board/${c.ref}` };
}

// ---------------------------------------------------------------- raise
const NewCr = z.object({
  programId: z.string().min(1),
  moduleId: z.string().optional().default(""),
  title: z.string().trim().min(3, "Say what is changing.").max(200),
  reason: z.string().trim().max(5000).optional().default(""),
  source: z.enum(["CUSTOMER_REQUEST", "GAP", "MILESTONE", "INTERNAL"]).optional().default("CUSTOMER_REQUEST"),
  sourceRef: z.string().trim().max(60).optional().default(""),
  billing: z.enum(["BILLABLE", "RESERVED_HOURS", "GOODWILL", "ABSORBED"]).optional().default("BILLABLE"),
  pricing: z.enum(["TM", "FIXED"]).optional().default("TM"),
});

export async function raiseCr(form: FormData) {
  const user = await requireUser();
  const p = NewCr.safeParse(Object.fromEntries(form));
  if (!p.success) back("/change-board/new", p.error.issues[0].message);
  const v = p.data!;
  const role = roleIn(user, v.programId);
  if (!role || !canRaiseCr(role)) throw new Error("Not allowed");
  const cust = isCustomer(role);
  if (v.moduleId && !(await db.module.findFirst({ where: { id: v.moduleId, stream: { programId: v.programId } } }))) back("/change-board/new", "Module not found in this program.");
  const c = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, v.programId, "CR");
    return tx.changeRequest.create({
      data: {
        ref, programId: v.programId, moduleId: v.moduleId || null, title: v.title, reason: v.reason || null,
        source: cust ? "CUSTOMER_REQUEST" : v.source, sourceRef: v.sourceRef || null, requestedById: user.id, requestedByName: user.name,
        billing: canSeeMoney(role) ? v.billing : "BILLABLE", pricing: canSeeMoney(role) ? v.pricing : "TM",
        log: { create: { who: user.name, text: cust ? "Requested by the customer" : "Raised" } },
      },
    });
  });
  await audit("CR_RAISED", { userId: user.id, entity: "ChangeRequest", entityId: c.id, detail: { ref: c.ref } });
  revalidatePath("/change-board");
  redirect(`/change-board/${c.ref}?saved=1`);
}

// ---------------------------------------------------------------- impact assessment
const Edit = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(3).max(200),
  reason: z.string().trim().max(5000).optional().default(""),
  moduleId: z.string().optional().default(""),
  milestoneId: z.string().optional().default(""),
  scheduleImpactDays: z.coerce.number().int().min(0).max(999),
  impact: z.string().trim().max(2000).optional().default(""),
  billing: z.enum(["BILLABLE", "RESERVED_HOURS", "GOODWILL", "ABSORBED"]).optional(),
  pricing: z.enum(["TM", "FIXED"]).optional(),
  fixedPrice: z.string().optional(),
});

const ASSESSABLE = ["DRAFT", "IMPACT_ASSESSMENT"];

export async function editCr(form: FormData) {
  const { user, c, role, path } = await load(String(form.get("id")));
  if (!canAssessCr(role) || !ASSESSABLE.includes(c.stage)) throw new Error("Not allowed");
  const p = Edit.safeParse(Object.fromEntries(form));
  if (!p.success) back(path, p.error.issues[0].message);
  const v = p.data!;
  if (v.moduleId && !(await db.module.findFirst({ where: { id: v.moduleId, stream: { programId: c.programId } } }))) back(path, "Module not found.");
  if (v.milestoneId && !(await db.milestone.findFirst({ where: { id: v.milestoneId, programId: c.programId } }))) back(path, "Milestone not found.");
  const money = canSeeMoney(role)
    ? { billing: v.billing ?? c.billing, pricing: v.pricing ?? c.pricing, fixedPrice: v.fixedPrice ? new Prisma.Decimal(Number(v.fixedPrice) || 0) : null }
    : {};
  await db.changeRequest.update({
    where: { id: c.id },
    data: { title: v.title, reason: v.reason || null, moduleId: v.moduleId || null, milestoneId: v.milestoneId || null, scheduleImpactDays: v.scheduleImpactDays, impact: v.impact || null, ...money },
  });
  await db.crLog.create({ data: { crId: c.id, who: user.name, text: "Impact assessment updated" } });
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}

export async function addCrEffort(form: FormData) {
  const { c, role, path } = await load(String(form.get("id")));
  if (!canAssessCr(role) || !ASSESSABLE.includes(c.stage)) throw new Error("Not allowed");
  const hours = Number(form.get("hours"));
  if (!(hours > 0 && hours <= 10000)) back(path, "Hours must be more than 0.");
  const rate = await db.rateCard.findUnique({ where: { role_currency: { role: String(form.get("role")), currency: c.program.currency } } });
  if (!rate) back(path, `That role has no ${c.program.currency} rate in the rate card.`);
  await db.crEffort.create({ data: { crId: c.id, role: rate!.role, hours, costRate: rate!.costRate, billRate: rate!.billRate } });
  revalidatePath(path);
  redirect(`${path}?saved=1#impact`);
}

export async function removeCrEffort(form: FormData) {
  const { c, role, path } = await load(String(form.get("id")));
  if (!canAssessCr(role) || !ASSESSABLE.includes(c.stage)) throw new Error("Not allowed");
  await db.crEffort.deleteMany({ where: { id: String(form.get("effortId")), crId: c.id } });
  revalidatePath(path);
  redirect(`${path}?saved=1#impact`);
}

// ---------------------------------------------------------------- stage moves and financial hooks
export async function moveCr(form: FormData) {
  const { user, c, role, path } = await load(String(form.get("id")));
  const to = String(form.get("to")) as Stage;
  const comment = String(form.get("comment") || "").trim().slice(0, 1000);
  const facts = factsOf(c, await limitsOf(c.program));
  const act = crActions(facts, role).actions.find((a) => a.to === to);
  if (!act) throw new Error("Not allowed");
  if (to === "INTERNAL_APPROVAL" && !facts.estimated) back(path, c.pricing === "FIXED" ? "Enter the fixed price first." : "Add effort lines first.");
  if ((to === "REJECTED" || to === "DEFERRED" || (to === "IN_DELIVERY" && c.stage === "CUSTOMER_ACCEPTANCE")) && !comment) back(path, "Add a comment saying why.");
  const changeOrderNo = String(form.get("changeOrderNo") || "").trim();
  if (act.kind === "CHANGE_ORDER" && !changeOrderNo) back(path, "Enter the change order number.");

  const cust = isCustomer(role);
  const now = new Date();
  const x = totalsOf(c);
  const cur = c.program.currency;
  const notes: string[] = [];

  await db.$transaction(async (tx) => {
    const data: Prisma.ChangeRequestUpdateInput = { stage: to };
    if (to === "REJECTED" || to === "DEFERRED") data.offAtStage = c.stage;
    if (to === "CUSTOMER_APPROVAL") {
      await tx.crApproval.create({ data: { crId: c.id, step: "INTERNAL", approverRole: role, approverId: user.id, approverName: user.name, decision: "APPROVED", comment: comment || null } });
      notes.push(`approved internally at ${fmtMoney(x.price, cur)}`);
    }
    if (c.stage === "INTERNAL_APPROVAL" && to === "IMPACT_ASSESSMENT") notes.push("sent back to impact assessment");
    if (c.stage === "CUSTOMER_APPROVAL" && (to === "CONTRACT_UPDATE" || to === "IN_DELIVERY")) {
      await tx.crApproval.create({ data: { crId: c.id, step: "CUSTOMER", approverRole: role, approverId: user.id, approverName: user.name, decision: cust ? "APPROVED" : "RECORDED", comment: comment || null } });
      notes.push(cust ? "approved by the customer" : "customer approval recorded (email or signed form)");
    }
    // Delivery starts: change order (billable), contract value, milestone value and date, delivery task in the plan.
    if (to === "IN_DELIVERY" && (c.stage === "CONTRACT_UPDATE" || c.stage === "CUSTOMER_APPROVAL")) {
      if (c.stage === "CONTRACT_UPDATE") {
        data.changeOrderNo = changeOrderNo; data.changeOrderAt = now;
        if (x.price > 0) {
          // NULL + n stays NULL in SQL, so a program without a contract value starts from 0.
          const prog = await tx.program.findUniqueOrThrow({ where: { id: c.programId }, select: { contractValue: true } });
          await tx.program.update({ where: { id: c.programId }, data: { contractValue: Number(prog.contractValue ?? 0) + x.price } });
          notes.push(`change order ${changeOrderNo} recorded; contract value +${fmtMoney(x.price, cur)}`);
        }
      }
      if (c.milestoneId) {
        const ms = await tx.milestone.findUnique({ where: { id: c.milestoneId } });
        if (ms) {
          const upd: Prisma.MilestoneUpdateInput = {};
          if (c.billing === "BILLABLE" && x.price > 0) upd.value = Number(ms.value ?? 0) + x.price;
          if (c.scheduleImpactDays && ms.due) upd.due = new Date(+ms.due + c.scheduleImpactDays * 864e5);
          if (Object.keys(upd).length) {
            await tx.milestone.update({ where: { id: ms.id }, data: upd });
            notes.push(`milestone ${ms.code}${upd.value ? ` value +${fmtMoney(x.price, cur)}` : ""}${upd.due ? ` moved ${c.scheduleImpactDays} days` : ""}`);
          }
        }
      }
      if (c.moduleId && !c.deliveryTaskId) {
        const mod = await tx.module.findUnique({ where: { id: c.moduleId }, include: { stream: true } });
        if (mod) {
          const lead = mod.leadId ? await tx.user.findUnique({ where: { id: mod.leadId } }) : null;
          const days = Math.max(1, Math.ceil((x.hours || 6) / 6));
          const ref = await nextRef(tx, mod.stream.programId, "TSK");
          const task = await tx.task.create({
            data: {
              id: randomUUID(), ref, moduleId: mod.id, milestoneId: c.milestoneId, title: `${c.ref} ${c.title}`, detail: `Delivery of change request ${c.ref}.`,
              ownerId: lead?.id ?? null, ownerName: lead?.name ?? null, plannedStart: new Date(now.toISOString().slice(0, 10)),
              plannedEnd: new Date(+new Date(now.toISOString().slice(0, 10)) + Math.ceil(days * 1.4) * 864e5), effortDays: x.hours / 6, sortOrder: 99999,
            },
          });
          data.deliveryTaskId = task.id;
          notes.push(`delivery task ${ref} added to the ${mod.code} plan`);
        }
      }
    }
    if (to === "CUSTOMER_ACCEPTANCE") {
      if (c.deliveryTaskId) await tx.task.updateMany({ where: { id: c.deliveryTaskId }, data: { pctComplete: 1, status: "COMPLETE", actualEnd: new Date(now.toISOString().slice(0, 10)) } });
      notes.push("delivered; customer acceptance requested");
    }
    if (c.stage === "CUSTOMER_ACCEPTANCE" && to === "IN_DELIVERY") notes.push("not accepted, sent back to delivery");
    if (c.stage === "CUSTOMER_ACCEPTANCE" && (to === "INVOICED" || to === "CLOSED")) {
      await tx.crApproval.create({ data: { crId: c.id, step: "ACCEPTANCE", approverRole: role, approverId: user.id, approverName: user.name, decision: cust ? "ACCEPTED" : "RECORDED", comment: comment || null } });
      if (to === "INVOICED") {
        const s = await tx.sequence.upsert({ where: { programId_code: { programId: c.programId, code: "INV" } }, update: { next: { increment: 1 } }, create: { programId: c.programId, code: "INV", next: 2 } });
        const no = `INV-${c.program.number}-${String(s.next - 1).padStart(4, "0")}`;
        data.invoiceNo = no; data.invoiceAmount = x.price; data.invoicedAt = now;
        notes.push(`accepted; invoice ${no} for ${fmtMoney(x.price, cur)} raised`);
      } else if (c.billing === "RESERVED_HOURS") {
        const contract = await tx.amsContract.findFirst({ where: { programId: c.programId, active: true } });
        if (contract && x.hours) await tx.amsHours.create({ data: { contractId: contract.id, crId: c.id, userId: user.id, hours: x.hours, note: `${c.ref} accepted` } });
        notes.push(`accepted; ${x.hours} h drawn from the reserved hours pool`);
      } else notes.push(`accepted; ${c.billing === "GOODWILL" ? "goodwill" : "absorbed"}, no invoice`);
    }
    if (to === "CLOSED" && c.stage === "INVOICED") notes.push("payment received; closed");
    if (!notes.length) notes.push(STAGE_LABEL[to].toLowerCase());
    await tx.changeRequest.update({ where: { id: c.id }, data });
    await tx.crLog.create({ data: { crId: c.id, who: user.name, text: notes.join("; ") + (comment ? ` · ${comment}` : "") } });
  });
  await audit("CR_STAGE", { userId: user.id, entity: "ChangeRequest", entityId: c.id, detail: { ref: c.ref, from: c.stage, to } });
  revalidatePath(path);
  revalidatePath("/change-board");
  redirect(`${path}?saved=1`);
}

