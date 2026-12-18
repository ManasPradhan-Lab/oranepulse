import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isCustomer } from "@/lib/permissions";
import { programsFor, slaOf, ticketInclude } from "@/server/ams/data";
import { runSlaSweep } from "@/server/ams/sweep";
import { canConfigureAms, OPEN, PRIORITIES, STATUS_LABEL, STATUS_TONE, ticketAccess, TYPE_LABEL } from "@/server/ams/tickets";
import { Flash, ImportBox, Pri, Ref, SlaTag, when } from "@/components/ams/Bits";
import { TicketTabs } from "@/components/ams/TicketTabs";

export const metadata = { title: "Tickets · Orane Pulse" };

type SP = { tab?: string; program?: string; pr?: string; sla?: string; open?: string; q?: string; e?: string; msg?: string };

export default async function TicketsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = await programsFor(user, "TICKETS");
  const customer = progs.length > 0 && progs.every((p) => isCustomer(p.role));
  const tab = ["uat", "mine"].includes(sp.tab ?? "") ? sp.tab! : "queue";
  const config = progs.some((p) => canConfigureAms(p.role));
  const canRaise = progs.some((p) => ticketAccess(p.role, user.id).raise);

  if (!progs.length) return <><h1>Tickets</h1><p className="muted">You have no program where tickets are visible to your role.</p></>;
  await runSlaSweep(progs.map((p) => p.id)).catch((e) => console.error("[ams] sweep", e));

  const ids = sp.program && progs.some((p) => p.id === sp.program) ? [sp.program] : progs.map((p) => p.id);
  const where: Prisma.TicketWhereInput = {
    programId: { in: ids },
    ...(tab === "uat" ? { type: "UAT_ISSUE" } : tab === "queue" ? { type: { not: "UAT_ISSUE" } } : {}),
    ...(tab === "mine" ? (customer ? { raisedById: user.id } : { assigneeId: user.id }) : {}),
    ...(sp.pr ? { priority: sp.pr } : {}),
    ...(sp.open ? { status: { notIn: ["RESOLVED", "CLOSED", "CONVERTED_TO_CR"] } } : {}),
    ...(sp.q ? { OR: [{ subject: { contains: sp.q, mode: "insensitive" } }, { ref: { contains: sp.q, mode: "insensitive" } }] } : {}),
  };
  const all = await db.ticket.findMany({ where, include: ticketInclude, orderBy: { createdAt: "desc" }, take: 500 });
  const role = new Map(progs.map((p) => [p.id, p.role]));
  const visible = all.filter((t) => ticketAccess(role.get(t.programId) ?? null, user.id, t).view).map((t) => ({ t, s: slaOf(t) }));
  const rows = sp.sla ? visible.filter((x) => x.s.label === sp.sla) : visible;
  const open = visible.filter((x) => OPEN(x.t.status));

  return (
    <>
      <div className="crumbs">Tickets</div>
      <h1>Tickets</h1>
      <TicketTabs on={tab === "queue" ? "/tickets" : `/tickets?tab=${tab}`} customer={customer} config={config} />
      <Flash e={sp.e} msg={sp.msg} />
      <div className="tiles">
        <Link className="tile" href={`/tickets?tab=${tab}&open=1`}><label>Open</label><b>{open.length}</b><span>{open.filter((x) => x.t.type === "UAT_ISSUE").length} UAT issues</span></Link>
        <Link className="tile" href={`/tickets?tab=${tab}&sla=Breached`}><label>Breached</label><b style={{ color: "var(--r)" }}>{open.filter((x) => x.s.label === "Breached").length}</b><span>Resolution SLA passed</span></Link>
        <Link className="tile" href={`/tickets?tab=${tab}&sla=At+Risk`}><label>At Risk</label><b style={{ color: "#b38600" }}>{open.filter((x) => x.s.label === "At Risk").length}</b><span>75% or more used</span></Link>
        <Link className="tile" href={`/tickets?tab=${tab}&sla=Paused`}><label>Awaiting Customer</label><b>{open.filter((x) => x.t.status === "AWAITING_CUSTOMER").length}</b><span>SLA clock paused</span></Link>
      </div>
      <div className="toolbar">
        <form className="toolbar" method="get" style={{ margin: 0 }}>
        <input type="hidden" name="tab" value={tab} />
        {progs.length > 1 && (
          <select name="program" defaultValue={sp.program ?? ""} aria-label="Program">
            <option value="">Program: All</option>
            {progs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}
          </select>
        )}
        <select name="pr" defaultValue={sp.pr ?? ""} aria-label="Priority"><option value="">Priority: All</option>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
        <select name="sla" defaultValue={sp.sla ?? ""} aria-label="SLA"><option value="">SLA: All</option>{["On Track", "At Risk", "Breached", "Paused", "Met", "Stopped · CR"].map((p) => <option key={p}>{p}</option>)}</select>
        <label className="small"><input type="checkbox" name="open" value="1" defaultChecked={!!sp.open} /> Open only</label>
        <input type="search" name="q" defaultValue={sp.q ?? ""} placeholder="Search subject or ID" aria-label="Search tickets" />
        <button className="btn">Filter</button>
        </form>
        <span className="sp" />
        {!customer && config && <ImportBox kind="tickets" />}
        {canRaise && <Link className="btn primary" href={`/tickets/new${tab === "uat" ? "?type=UAT_ISSUE" : ""}`}>+ Raise {tab === "uat" || customer ? "UAT Issue or Ticket" : "Ticket"}</Link>}
      </div>
      <section className="widget">
        <table>
          <thead><tr><th>ID</th><th>Subject</th><th>Priority</th><th>Module</th><th>Status</th><th>SLA</th><th>Assignee</th><th>Raised</th></tr></thead>
          <tbody>
            {rows.map(({ t, s }) => (
              <tr key={t.id} className="click">
                <td><Link href={`/tickets/${t.ref}`}><Ref r={t.ref} /></Link></td>
                <td><Link href={`/tickets/${t.ref}`}>{t.subject}</Link><div className="muted small">{TYPE_LABEL[t.type]} · {t.program.code}{t.gap ? ` · ${t.gap.gapCode}` : ""} · {t.requesterName}</div></td>
                <td><Pri p={t.priority} /></td>
                <td>{t.module?.code ?? "–"}</td>
                <td><span className={`loz ${STATUS_TONE[t.status] ?? ""}`}>{STATUS_LABEL[t.status] ?? t.status}</span></td>
                <td><SlaTag s={s} showLeft /></td>
                <td>{t.assignee?.name ?? <span className="muted">Unassigned</span>}</td>
                <td className="small">{when(t.createdAt, t.contract?.utcOffsetMin)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="muted">No tickets match.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
