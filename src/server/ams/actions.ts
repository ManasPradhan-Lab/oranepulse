"use server";
// Ticket actions. Every action re-checks access on the server (ticketAccess from the permission matrix).
// Input mistakes go back to the page as ?e=message; permission failures throw.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { roleIn, canOpenProgram } from "@/lib/permissions";
import { calendarOf, policiesOf } from "./data";
import { createTicket } from "./create";
import { policyFor, slaMinutes } from "./sla";
import { allowedNext, OPEN, STATUS_LABEL, ticketAccess } from "./tickets";
import { ticketEmail } from "./notify";

const back = (path: string, e: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}e=${encodeURIComponent(e)}`);
const emails = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const EMAIL = z.string().email();

async function load(id: string, user: CurrentUser) {
  const t = await db.ticket.findUnique({ where: { id }, include: { contract: { include: { slaPolicies: true, escalation: true } }, module: true } });
  if (!t || !canOpenProgram(user, t.programId)) throw new Error("Ticket not found");
  const role = roleIn(user, t.programId);
  return { t, role, a: ticketAccess(role, user.id, t) };
}

// ---------------------------------------------------------------- raise
const NewTicket = z.object({
  programId: z.string().min(1),
  type: z.enum(["INCIDENT", "SR", "UAT_ISSUE"]),
  priority: z.enum(["P1", "P2", "P3", "P4"]),
  moduleId: z.string().optional().default(""),
  subject: z.string().trim().min(3, "Subject is too short").max(200),
  description: z.string().trim().max(10000).optional().default(""),
  gapCode: z.string().trim().optional().default(""),
  channel: z.enum(["PORTAL", "IN_APP", "EMAIL", "PHONE"]).optional(),
  requesterName: z.string().trim().optional().default(""),
  requesterEmail: z.string().trim().optional().default(""),
  cc: z.string().optional().default(""),
});

export async function raiseTicket(form: FormData) {
  const user = await requireUser();
  const p = NewTicket.safeParse(Object.fromEntries(form));
  if (!p.success) back("/tickets/new", p.error.issues[0].message);
  const v = p.data!;
  const role = roleIn(user, v.programId);
  const a = ticketAccess(role, user.id);
  if (!a.raise) throw new Error("Not allowed");
  const cc = emails(v.cc);
  if (cc.some((e) => !EMAIL.safeParse(e).success)) back("/tickets/new", "CC List has an address that is not an email.");
  const ref = await createTicket({
    programId: v.programId, type: v.type, priority: v.priority, moduleId: v.moduleId || null, subject: v.subject, description: v.description,
    gapCode: v.gapCode, cc,
    // Internal staff may log a ticket on behalf of a customer (phone, email); customers raise for themselves in the portal.
    channel: a.customer ? "PORTAL" : v.channel ?? "IN_APP",
    requesterName: !a.customer && v.requesterName ? v.requesterName : user.name,
    requesterEmail: !a.customer && v.requesterEmail && EMAIL.safeParse(v.requesterEmail).success ? v.requesterEmail.toLowerCase() : user.email,
    raisedById: user.id, authorName: user.name,
  }).catch((e: Error) => back("/tickets/new", e.message));
  redirect(`/tickets/${ref}?saved=1`);
}

// ---------------------------------------------------------------- update (status, priority, assignee)
const Update = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  priority: z.enum(["P1", "P2", "P3", "P4"]).optional(),
  assigneeId: z.string().optional(),
  note: z.string().trim().max(5000).optional().default(""),
  breachReason: z.string().trim().max(500).optional(),
});

export async function updateTicket(form: FormData) {
  const user = await requireUser();
  const v = Update.parse(Object.fromEntries(form));
  const { t, a } = await load(v.id, user);
  const path = `/tickets/${t.ref}`;
  const now = new Date();
  const data: Record<string, unknown> = {};
  const events: [string, { message?: string }][] = [];
  const log: string[] = [];

  if (v.status && v.status !== t.status) {
    if (!allowedNext(t.type, t.status, a.customer, t.resolvedAt, now).includes(v.status) || (a.customer ? !a.reply : !a.work)) throw new Error("Not allowed");
    const s = v.status;
    const x = policyFor(t.priority, policiesOf(t.contract)).clock24x7;
    if (t.status === "AWAITING_CUSTOMER" && t.pausedSince) {
      data.pausedMinutes = t.pausedMinutes + slaMinutes(t.pausedSince, now, calendarOf(t.contract), x);
      data.pausedSince = null;
    }
    if (s === "AWAITING_CUSTOMER") data.pausedSince = now;
    if (s === "RESOLVED" || s === "READY_FOR_RETEST") data.resolvedAt = now;
    if (s === "CLOSED") { data.closedAt = now; if (!t.resolvedAt) data.resolvedAt = now; }
    if (["IN_PROGRESS", "FIXING", "TRIAGE", "NEW"].includes(s) && !OPEN(t.status) || (s === "FIXING" && t.status === "READY_FOR_RETEST")) {
      data.resolvedAt = null; data.closedAt = null;
    }
    if (!a.customer && !t.firstResponseAt && t.status === "NEW") data.firstResponseAt = now;
    data.status = s;
    log.push(`Status changed to ${STATUS_LABEL[s]}${v.note ? `. ${v.note}` : ""}`);
    const ev = { AWAITING_CUSTOMER: "need_info", RESOLVED: "resolved", CLOSED: "closed", READY_FOR_RETEST: "retest" }[s];
    if (ev) events.push([ev, { message: v.note }]);
    if (a.customer && (s === "IN_PROGRESS" || s === "FIXING")) events.push(["cust_reply", { message: `Reopened by ${user.name}. ${v.note}` }]);
  }
  if (!a.customer && a.work) {
    if (v.priority && v.priority !== t.priority) {
      data.priority = v.priority; data.riskNotified = false; data.breachNotified = false; data.escalatedTo = null;
      log.push(`Priority changed from ${t.priority} to ${v.priority}`);
      events.push(["priority", {}]);
    }
    if (v.assigneeId !== undefined && (v.assigneeId || null) !== t.assigneeId) {
      if (v.assigneeId) {
        const m = await db.membership.findFirst({ where: { programId: t.programId, userId: v.assigneeId } });
        if (!m || m.role.startsWith("CUST_")) back(path, "The assignee must be an Orane member of the program.");
      }
      data.assigneeId = v.assigneeId || null;
      const who = v.assigneeId ? (await db.user.findUnique({ where: { id: v.assigneeId } }))?.name : "nobody";
      log.push(`Assigned to ${who}`);
      if (v.assigneeId) events.push(["assigned", {}]);
    }
    if (v.breachReason !== undefined && v.breachReason !== (t.breachReason ?? "")) data.breachReason = v.breachReason || null;
  }
  if (!Object.keys(data).length) redirect(path);
  await db.ticket.update({ where: { id: t.id }, data: { ...data, messages: log.length ? { create: { authorId: user.id, authorName: user.name, body: log.join(" · ") } } : undefined } });
  await audit("TICKET_UPDATED", { userId: user.id, entity: "Ticket", entityId: t.id, detail: { ref: t.ref, changes: log } });
  for (const [ev, x] of events) await ticketEmail(t.id, ev, x);
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}

// ---------------------------------------------------------------- conversation
const Msg = z.object({ id: z.string().min(1), body: z.string().trim().min(1, "Write a message first.").max(10000), internal: z.string().optional() });

export async function postTicketMessage(form: FormData) {
  const user = await requireUser();
  const p = Msg.safeParse(Object.fromEntries(form));
  const { t, a } = await load(String(form.get("id")), user);
  const path = `/tickets/${t.ref}`;
  if (!p.success) back(path, p.error.issues[0].message);
  if (!a.reply) throw new Error("Not allowed");
  const internal = !a.customer && p.data!.internal === "on";
  const now = new Date();
  const data: Record<string, unknown> = {};
  if (a.customer && t.status === "AWAITING_CUSTOMER") {
    // A customer reply restarts a paused SLA clock.
    const x = policyFor(t.priority, policiesOf(t.contract)).clock24x7;
    data.pausedMinutes = t.pausedMinutes + (t.pausedSince ? slaMinutes(t.pausedSince, now, calendarOf(t.contract), x) : 0);
    data.pausedSince = null; data.status = "IN_PROGRESS";
  }
  if (!a.customer && !internal && !t.firstResponseAt) data.firstResponseAt = now;
  await db.ticket.update({ where: { id: t.id }, data: { ...data, messages: { create: { authorId: user.id, authorName: user.name, internal, body: p.data!.body } } } });
  if (a.customer) await ticketEmail(t.id, "cust_reply", { message: p.data!.body });
  else if (!internal) await ticketEmail(t.id, "reply", { message: p.data!.body });
  revalidatePath(path);
  redirect(`${path}?saved=1#conversation`);
}

// ---------------------------------------------------------------- hours, CC list
export async function logTicketHours(form: FormData) {
  const user = await requireUser();
  const { t, a } = await load(String(form.get("id")), user);
  if (!a.work) throw new Error("Not allowed");
  const h = Number(form.get("hours"));
  const path = `/tickets/${t.ref}`;
  if (!(h > 0 && h <= 24)) back(path, "Hours must be between 0 and 24.");
  await db.$transaction([
    db.ticket.update({ where: { id: t.id }, data: { hoursLogged: { increment: h } } }),
    ...(t.contractId ? [db.amsHours.create({ data: { contractId: t.contractId, ticketId: t.id, userId: user.id, hours: h, note: String(form.get("note") || "") || null } })] : []),
  ]);
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}

export async function updateTicketCc(form: FormData) {
  const user = await requireUser();
  const { t, a } = await load(String(form.get("id")), user);
  if (!a.work && !(a.customer && a.reply)) throw new Error("Not allowed");
  const cc = emails(String(form.get("cc") || ""));
  const path = `/tickets/${t.ref}`;
  if (cc.some((e) => !EMAIL.safeParse(e).success)) back(path, "CC List has an address that is not an email.");
  await db.ticket.update({ where: { id: t.id }, data: { ccEmails: [...new Set(cc)] } });
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}

// ---------------------------------------------------------------- convert to CR
export async function convertToCr(form: FormData) {
  const user = await requireUser();
  const { t, a } = await load(String(form.get("id")), user);
  if (!a.work || a.customer || t.type === "UAT_ISSUE" || !OPEN(t.status)) throw new Error("Not allowed");
  const cr = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, t.programId, "CR");
    const c = await tx.changeRequest.create({
      data: {
        ref, programId: t.programId, moduleId: t.moduleId, ticketId: t.id, title: t.subject,
        reason: `Raised from ticket ${t.ref}: ${t.description || t.subject}`, source: "AMS_TICKET", sourceRef: t.ref,
        requestedById: t.raisedById, requestedByName: t.requesterName, billing: "RESERVED_HOURS",
        log: { create: { who: user.name, text: `Raised from ticket ${t.ref}` } },
      },
    });
    await tx.ticket.update({
      where: { id: t.id },
      data: { status: "CONVERTED_TO_CR", pausedSince: null, messages: { create: { authorId: user.id, authorName: user.name, body: `Converted to ${ref}. The Change Board will assess impact and price; the SLA clock has stopped.` } } },
    });
    return c;
  });
  await audit("TICKET_TO_CR", { userId: user.id, entity: "Ticket", entityId: t.id, detail: { ref: t.ref, cr: cr.ref } });
  await ticketEmail(t.id, "cr", { cr: cr.ref });
  revalidatePath("/change-board");
  redirect(`/change-board/${cr.ref}?saved=1`);
}
