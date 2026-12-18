import "server-only";
// Sends ticket emails by the program's rules and logs every one (TicketEmail, the ticket's "Emails Sent" tab).
// Without SMTP_URL the mail is printed to the server log (status QUEUED), like sign-in codes.
import { db } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import { when } from "./money";
import { effectiveRules, render, threadSubject, type RecipientRole } from "./email-rules";
import { escalationOf, membersWithRole, slaOf, ticketInclude, type TicketRow } from "./data";
import { minText } from "./sla";
import { STATUS_LABEL, TYPE_LABEL } from "./tickets";

const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function recipients(t: TicketRow, roles: string[], level?: string): Promise<string[]> {
  const out: string[] = [];
  const add = (u: { email: string }[]) => out.push(...u.map((x) => x.email));
  for (const r of roles as RecipientRole[]) {
    if (r === "Requester") out.push(t.requesterEmail);
    else if (r === "Ticket CC List") out.push(...t.ccEmails);
    else if (r === "Assignee" && t.assignee) out.push(t.assignee.email);
    else if (r === "Module Lead" && t.module?.leadId) add(await db.user.findMany({ where: { id: t.module.leadId, active: true } }));
    else if (r === "Delivery Manager") add(await membersWithRole(t.programId, "DELIVERY_MGR"));
    else if (r === "Program Manager") add(await membersWithRole(t.programId, "PROGRAM_MGR"));
    else if (r === "Customer Sponsor") add(await membersWithRole(t.programId, "CUST_SPONSOR"));
    else if (r === "Escalation Level Contact" && level) {
      const e = escalationOf(t.contract).find((x) => x.level === level);
      if (e?.contactRole) add(await membersWithRole(t.programId, e.contactRole));
      if (level === "L5") add(await membersWithRole(t.programId, "CUST_SPONSOR"));
    }
  }
  return [...new Set(out.filter(Boolean).map((e) => e.toLowerCase()))];
}

/** Sends one event's email for a ticket. Returns how many people it went to (0 when the rule is off or nobody qualifies). */
export async function ticketEmail(ticketId: string, event: string, extra: { message?: string; level?: string; cr?: string } = {}): Promise<number> {
  const t = await db.ticket.findUnique({ where: { id: ticketId }, include: ticketInclude });
  if (!t) return 0;
  const rows = await db.ticketEmailRule.findMany({ where: { programId: t.programId } });
  const rule = effectiveRules(rows).find((r) => r.event === event);
  if (!rule?.enabled) return 0;
  const to = await recipients(t, rule.to, extra.level);
  const cc = (await recipients(t, rule.cc, extra.level)).filter((e) => !to.includes(e));
  if (!to.length && !cc.length) return 0;
  const s = slaOf(t);
  const vars = {
    id: t.ref, subject: t.subject, type: TYPE_LABEL[t.type], priority: t.priority, module: t.module?.code ?? "",
    requester: t.requesterName, assignee: t.assignee?.name ?? "Unassigned", status: STATUS_LABEL[t.status] ?? t.status,
    resp_due: when(s.responseDue, t.contract?.utcOffsetMin), res_due: when(s.resolutionDue, t.contract?.utcOffsetMin), left: minText(s.leftMin), level: extra.level ?? "", pct: s.pct,
    gap: t.gap?.gapCode ?? "", cr: extra.cr ?? "", message: extra.message ?? "", link: `${appUrl()}/tickets/${t.ref}`,
  };
  const subject = threadSubject(render(rule.subjectTpl, vars), t.ref);
  const body = render(rule.bodyTpl, vars);
  let status = "QUEUED";
  try {
    const r = await sendMail({ to: (to.length ? to : cc).join(", "), cc: to.length && cc.length ? cc.join(", ") : undefined, subject, text: body });
    status = r.delivered ? "DELIVERED" : "QUEUED";
  } catch (e) {
    console.error("[ams] email failed", t.ref, event, e);
    status = "FAILED";
  }
  await db.ticketEmail.create({ data: { ticketId: t.id, event, to: to.length ? to : cc, cc: to.length ? cc : [], subject, body, status } });
  return to.length + cc.length;
}
