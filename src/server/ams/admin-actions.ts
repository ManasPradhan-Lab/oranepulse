"use server";
// AMS configuration: contracts, SLA policy, escalation matrix, email rules, rate card, held inbound mail.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma, type Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ALL_ROLES, roleIn } from "@/lib/permissions";
import { canConfigureAms, canEditContracts } from "./tickets";
import { DEFAULT_ESCALATION, DEFAULT_SLA } from "./sla";
import { DEFAULT_RULES, RECIPIENT_ROLES } from "./email-rules";
import { createTicket } from "./create";

const CFG = "/tickets/setup";
const back = (path: string, e: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}e=${encodeURIComponent(e)}`);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

async function contractFor(id: string, check: (r: Role | null) => boolean) {
  const user = await requireUser();
  const c = await db.amsContract.findUnique({ where: { id } });
  if (!c || !check(roleIn(user, c.programId))) throw new Error("Not allowed");
  return { user, c };
}

// ---------------------------------------------------------------- contracts
const ContractIn = z.object({
  id: z.string().optional().default(""),
  programId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  slaTier: z.string().trim().max(40).default("Gold"),
  model: z.enum(["RESERVED_HOURS", "TICKET_PACK"]),
  reservedPerMonth: z.coerce.number().min(0),
  carryForward: z.coerce.number().min(0),
  overageRate: z.string().optional().default(""),
  utcOffsetMin: z.coerce.number().int().min(-720).max(840),
  dayStart: z.string().regex(HHMM, "Day Start must be HH:MM"),
  dayEnd: z.string().regex(HHMM, "Day End must be HH:MM"),
  holidays: z.string().optional().default(""),
  mailbox: z.string().trim().optional().default(""),
});

export async function saveContract(form: FormData) {
  const user = await requireUser();
  const p = ContractIn.safeParse(Object.fromEntries(form));
  if (!p.success) back(CFG, p.error.issues[0].message);
  const v = p.data!;
  if (!canEditContracts(roleIn(user, v.programId))) throw new Error("Not allowed");
  const holidays = v.holidays.split(/[,\s]+/).filter(Boolean).map((s) => new Date(s + "T00:00:00Z"));
  if (holidays.some((d) => isNaN(+d))) back(CFG, "Holidays must be dates like 2026-12-25, separated by commas.");
  if (v.mailbox && !z.string().email().safeParse(v.mailbox).success) back(CFG, "Mailbox must be an email address.");
  const workDays = form.getAll("workDays").map(Number).filter((n) => n >= 0 && n <= 6);
  const data = {
    programId: v.programId, name: v.name, slaTier: v.slaTier, model: v.model, reservedPerMonth: v.reservedPerMonth, carryForward: v.carryForward,
    overageRate: v.overageRate ? new Prisma.Decimal(Number(v.overageRate) || 0) : null, utcOffsetMin: v.utcOffsetMin, dayStart: v.dayStart, dayEnd: v.dayEnd,
    workDays: workDays.length ? workDays : [1, 2, 3, 4, 5], holidays, mailbox: v.mailbox.toLowerCase() || null,
  };
  if (v.id) {
    const { c } = await contractFor(v.id, canEditContracts);
    await db.amsContract.update({ where: { id: c.id }, data });
  } else {
    await db.amsContract.create({
      data: {
        ...data,
        slaPolicies: { create: DEFAULT_SLA.map((s) => ({ ...s })) },
        escalation: { create: DEFAULT_ESCALATION.map((e) => ({ ...e, contactRole: e.contactRole as Role | null })) },
      },
    }).catch(() => back(CFG, "That mailbox is already used by another contract."));
  }
  await audit("AMS_CONTRACT_SAVED", { userId: user.id, entity: "AmsContract", detail: { name: v.name } });
  revalidatePath(CFG);
  redirect(`${CFG}?saved=1`);
}

// ---------------------------------------------------------------- SLA policy and escalation matrix
export async function saveSla(form: FormData) {
  const { user, c } = await contractFor(String(form.get("contractId")), canConfigureAms);
  for (const p of ["P1", "P2", "P3", "P4"]) {
    const r = Number(form.get(`${p}.response`)), s = Number(form.get(`${p}.resolution`));
    if (!(r > 0 && s > 0 && r <= s)) back(CFG, `${p}: response and resolution minutes must be above 0, response not more than resolution.`);
    const clock24x7 = form.get(`${p}.clock`) === "24x7";
    await db.slaPolicy.upsert({
      where: { contractId_priority: { contractId: c.id, priority: p } },
      update: { responseMin: r, resolutionMin: s, clock24x7 },
      create: { contractId: c.id, priority: p, responseMin: r, resolutionMin: s, clock24x7 },
    });
  }
  await audit("AMS_SLA_SAVED", { userId: user.id, entity: "AmsContract", entityId: c.id });
  revalidatePath(CFG);
  redirect(`${CFG}?saved=1`);
}

export async function saveEscalation(form: FormData) {
  const { user, c } = await contractFor(String(form.get("contractId")), canConfigureAms);
  let last = -1;
  for (const l of ["L1", "L2", "L3", "L4", "L5"]) {
    const pct = Number(form.get(`${l}.pct`));
    if (!(pct >= 0 && pct <= 500) || pct < last) back(CFG, "Escalation % must rise from L1 to L5 (0 to 500).");
    last = pct;
    const role = String(form.get(`${l}.role`) || "");
    const contactRole = (ALL_ROLES as string[]).includes(role) ? (role as Role) : null;
    const contact = String(form.get(`${l}.contact`) || "").trim().slice(0, 120) || l;
    const channels = String(form.get(`${l}.channels`) || "Email").trim().slice(0, 60);
    await db.escalationLevel.upsert({
      where: { contractId_level: { contractId: c.id, level: l } },
      update: { contact, contactRole, triggerPct: pct, channels },
      create: { contractId: c.id, level: l, contact, contactRole, triggerPct: pct, channels },
    });
  }
  await audit("AMS_ESCALATION_SAVED", { userId: user.id, entity: "AmsContract", entityId: c.id });
  revalidatePath(CFG);
  redirect(`${CFG}?saved=1`);
}

// ---------------------------------------------------------------- email rules
export async function saveEmailRule(form: FormData) {
  const user = await requireUser();
  const programId = String(form.get("programId"));
  const event = String(form.get("event"));
  const path = `/tickets/emails?program=${encodeURIComponent(programId)}`;
  if (!canConfigureAms(roleIn(user, programId))) throw new Error("Not allowed");
  const d = DEFAULT_RULES.find((r) => r.event === event);
  if (!d) throw new Error("Unknown event");
  if (form.get("reset") === "1") {
    await db.ticketEmailRule.deleteMany({ where: { programId, event } });
  } else {
    const pick = (k: string) => form.getAll(k).map(String).filter((x) => (RECIPIENT_ROLES as readonly string[]).includes(x));
    const subjectTpl = String(form.get("subjectTpl") || "").trim().slice(0, 300);
    const bodyTpl = String(form.get("bodyTpl") || "").slice(0, 5000);
    if (!subjectTpl || !bodyTpl) back(path, "Subject and body are required.");
    const data = { enabled: form.get("enabled") === "on", to: pick("to"), cc: pick("cc"), subjectTpl, bodyTpl };
    await db.ticketEmailRule.upsert({ where: { programId_event: { programId, event } }, update: data, create: { programId, event, ...data } });
  }
  await audit("AMS_EMAIL_RULE_SAVED", { userId: user.id, entity: "Program", entityId: programId, detail: { event } });
  revalidatePath("/tickets/emails");
  redirect(`${path}&saved=1#${event}`);
}

// ---------------------------------------------------------------- rate card (Admin-owned)
export async function saveRate(form: FormData) {
  const user = await requireUser();
  if (user.orgRole !== "ADMIN") throw new Error("Not allowed");
  const role = String(form.get("role") || "").trim().slice(0, 80);
  const currency = String(form.get("currency") || "USD").trim().toUpperCase().slice(0, 3);
  const costRate = Number(form.get("costRate")), billRate = Number(form.get("billRate"));
  if (!role || !(costRate >= 0) || !(billRate >= 0)) back("/change-board/rates", "Role, cost rate and bill rate are required.");
  if (form.get("delete") === "1") await db.rateCard.deleteMany({ where: { role, currency } });
  else await db.rateCard.upsert({ where: { role_currency: { role, currency } }, update: { costRate, billRate }, create: { role, currency, costRate, billRate } });
  await audit("RATE_CARD_SAVED", { userId: user.id, entity: "RateCard", detail: { role, currency } });
  revalidatePath("/change-board/rates");
  redirect("/change-board/rates?saved=1");
}

// ---------------------------------------------------------------- inbound mail held for review
export async function decideHeldEmail(form: FormData) {
  const user = await requireUser();
  const h = await db.amsHeldEmail.findUnique({ where: { id: String(form.get("id")) }, include: { contract: true } });
  if (!h || h.status !== "HELD") throw new Error("Not found");
  const role = roleIn(user, h.contract.programId);
  if (!role || !canConfigureAms(role) && role !== "MODULE_LEAD") throw new Error("Not allowed");
  if (form.get("decision") === "ACCEPT") {
    const name = h.from.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
    const ref = await createTicket({
      programId: h.contract.programId, type: "INCIDENT", priority: "P3", moduleId: null, subject: h.subject.slice(0, 200) || "(no subject)",
      description: h.body, channel: "EMAIL", requesterName: name, requesterEmail: h.from, raisedById: null, authorName: name,
    });
    await db.amsHeldEmail.update({ where: { id: h.id }, data: { status: "ACCEPTED" } });
    redirect(`/tickets/${ref}?saved=1`);
  }
  await db.amsHeldEmail.update({ where: { id: h.id }, data: { status: "REJECTED" } });
  revalidatePath(CFG);
  redirect(`${CFG}?saved=1`);
}

