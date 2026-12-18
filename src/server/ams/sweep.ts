import "server-only";
// SLA sweep: sends "SLA at Risk" (75%), escalation (L2..L5 at the matrix %) and "SLA Breached" (100%) emails once each.
// Runs when a ticket list opens and from /api/ams/sweep (call it every few minutes from a scheduler with CRON_SECRET).
import { db } from "@/lib/db";
import { escalationLevel, AT_RISK_PCT } from "./sla";
import { escalationOf, slaOf, ticketInclude } from "./data";
import { ticketEmail } from "./notify";

const N = (l: string | null | undefined) => Number((l ?? "L1").slice(1)) || 1;

export async function runSlaSweep(programIds?: string[]) {
  const open = await db.ticket.findMany({
    where: { status: { notIn: ["RESOLVED", "CLOSED", "CONVERTED_TO_CR", "READY_FOR_RETEST", "AWAITING_CUSTOMER"] }, ...(programIds ? { programId: { in: programIds } } : {}) },
    include: ticketInclude,
  });
  let sent = 0;
  for (const t of open) {
    const s = slaOf(t);
    const data: { riskNotified?: boolean; breachNotified?: boolean; escalatedTo?: string } = {};
    if (s.pct >= AT_RISK_PCT && !t.riskNotified) { data.riskNotified = true; sent += await ticketEmail(t.id, "sla_risk"); }
    const lv = escalationLevel(s.pct, escalationOf(t.contract));
    if (N(lv) > 1 && N(lv) > N(t.escalatedTo)) { data.escalatedTo = lv; sent += await ticketEmail(t.id, "escalation", { level: lv }); }
    if (s.pct > 100 && !t.breachNotified) { data.breachNotified = true; sent += await ticketEmail(t.id, "breach"); }
    if (Object.keys(data).length) await db.ticket.update({ where: { id: t.id }, data });
  }
  return { checked: open.length, sent };
}
