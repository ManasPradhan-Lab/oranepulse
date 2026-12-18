// Inbound ticket mail (shared note section 4). The mail provider's webhook posts
// { from, to, subject, text } with "Authorization: Bearer $INBOUND_MAIL_SECRET".
// - Subject with [ticket number]: added to that ticket's conversation; a paused SLA restarts.
// - New mail to a contract mailbox from a program member: new ticket (channel Email, P3 until triaged) + acknowledgement.
// - Unknown sender: held for an AMS consultant to accept or reject (Tickets > Contracts and SLA).
import { z } from "zod";
import { db } from "@/lib/db";
import { roleIn } from "@/lib/permissions";
import { refInSubject } from "@/server/ams/email-rules";
import { calendarOf, policiesOf } from "@/server/ams/data";
import { policyFor, slaMinutes } from "@/server/ams/sla";
import { createTicket } from "@/server/ams/create";
import { ticketEmail } from "@/server/ams/notify";

export const dynamic = "force-dynamic";

const Mail = z.object({ from: z.string().min(3).max(320), to: z.string().optional().default(""), subject: z.string().max(500).default(""), text: z.string().max(100_000).default("") });
const addr = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

export async function POST(req: Request) {
  const secret = process.env.INBOUND_MAIL_SECRET;
  if (!secret) return new Response("INBOUND_MAIL_SECRET is not set", { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const p = Mail.safeParse(await req.json().catch(() => null));
  if (!p.success) return new Response("Bad request", { status: 400 });
  const from = addr(p.data.from);
  if (!z.string().email().safeParse(from).success) return new Response("Bad sender address", { status: 400 });
  const sender = await db.user.findUnique({ where: { email: from }, include: { memberships: true } });

  const ref = refInSubject(p.data.subject);
  if (ref) {
    const t = await db.ticket.findUnique({ where: { ref }, include: { contract: { include: { slaPolicies: true, escalation: true } } } });
    if (t) {
      const known = from === t.requesterEmail || t.ccEmails.includes(from) || (sender && roleIn(sender, t.programId));
      if (known) {
        const now = new Date();
        const restart = t.status === "AWAITING_CUSTOMER";
        const x = policyFor(t.priority, policiesOf(t.contract)).clock24x7;
        await db.ticket.update({
          where: { id: t.id },
          data: {
            ...(restart ? { status: "IN_PROGRESS", pausedSince: null, pausedMinutes: t.pausedMinutes + (t.pausedSince ? slaMinutes(t.pausedSince, now, calendarOf(t.contract), x) : 0) } : {}),
            messages: { create: { authorId: sender?.id ?? null, authorName: sender?.name ?? from, body: p.data.text || "(empty email)" } },
          },
        });
        await ticketEmail(t.id, "cust_reply", { message: p.data.text });
        return Response.json({ ok: true, ticket: t.ref, restarted: restart });
      }
    }
  }
  const contract = await db.amsContract.findFirst({ where: { mailbox: addr(p.data.to), active: true } });
  if (!contract) return Response.json({ ok: false, reason: "No contract uses this mailbox" }, { status: 404 });
  const role = sender ? roleIn(sender, contract.programId) : null;
  if (!sender || !role) {
    await db.amsHeldEmail.create({ data: { contractId: contract.id, from, subject: p.data.subject.slice(0, 300), body: p.data.text } });
    return Response.json({ ok: true, held: true });
  }
  const newRef = await createTicket({
    programId: contract.programId, type: "INCIDENT", priority: "P3", moduleId: null, subject: p.data.subject.slice(0, 200) || "(no subject)",
    description: p.data.text, channel: "EMAIL", requesterName: sender.name, requesterEmail: sender.email, raisedById: sender.id, authorName: sender.name,
  });
  return Response.json({ ok: true, ticket: newRef });
}
