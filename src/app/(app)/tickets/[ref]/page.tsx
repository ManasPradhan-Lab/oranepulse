import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { escalationLevel, minText, policyFor } from "@/server/ams/sla";
import { escalationOf, policiesOf, slaOf, ticketForUser } from "@/server/ams/data";
import { allowedNext, CHANNEL_LABEL, PRIORITIES, STATUS_LABEL, STATUS_TONE, TYPE_LABEL, OPEN } from "@/server/ams/tickets";
import { EVENT_LABEL } from "@/server/ams/email-rules";
import { convertToCr, logTicketHours, postTicketMessage, updateTicket, updateTicketCc } from "@/server/ams/actions";
import { Flash, Pri, Ref, SlaTag, when } from "@/components/ams/Bits";

export async function generateMetadata({ params }: { params: Promise<{ ref: string }> }) {
  return { title: `${(await params).ref} · Orane Pulse` };
}

export default async function TicketPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ e?: string; saved?: string; tab?: string }> }) {
  const { ref } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const { t, access: a } = await ticketForUser(ref, user);
  const s = slaOf(t);
  const off = t.contract?.utcOffsetMin ?? 180;
  const pol = policyFor(t.priority, policiesOf(t.contract));
  const [messages, emails, crs, members] = await Promise.all([
    db.ticketMessage.findMany({ where: { ticketId: t.id, ...(a.customer ? { internal: false } : {}) }, orderBy: { at: "asc" } }),
    a.customer ? [] : db.ticketEmail.findMany({ where: { ticketId: t.id }, orderBy: { at: "desc" } }),
    db.changeRequest.findMany({ where: { ticketId: t.id }, select: { ref: true, title: true, stage: true } }),
    a.work ? db.membership.findMany({ where: { programId: t.programId, role: { notIn: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE"] } }, include: { user: true }, orderBy: { user: { name: "asc" } } }) : [],
  ]);
  const next = allowedNext(t.type, t.status, a.customer, t.resolvedAt);
  const level = OPEN(t.status) ? escalationLevel(s.pct, escalationOf(t.contract)) : "L1";
  const tab = sp.tab === "emails" && !a.customer ? "emails" : "conversation";

  return (
    <>
      <div className="crumbs"><Link href="/tickets">Tickets</Link> › {t.type === "UAT_ISSUE" ? <Link href="/tickets?tab=uat">UAT Issues</Link> : t.program.code} › {t.ref}</div>
      <p className="muted small" style={{ margin: "8px 0 0" }}>{TYPE_LABEL[t.type]} · {t.program.number} · {t.program.name}{t.gap ? <> · Gap {t.gap.gapCode}</> : null}</p>
      <h1><Ref r={t.ref} /> {t.subject}</h1>
      <div className="form-row">
        <Pri p={t.priority} />
        <span className={`loz ${STATUS_TONE[t.status] ?? ""}`}>{STATUS_LABEL[t.status] ?? t.status}</span>
        <span>SLA <SlaTag s={s} /></span>
        {!a.customer && level !== "L1" && <span className="loz late">Escalated {level}</span>}
      </div>
      <Flash e={sp.e} saved={sp.saved} />
      {t.status === "CONVERTED_TO_CR" ? (
        <p className="note">Converted to {crs.map((c) => <Link key={c.ref} href={`/change-board/${c.ref}`}>{c.ref}</Link>)}. The SLA clock stopped; delivery follows the change request.</p>
      ) : (
        <>
          <span className={`slabar ${s.tone}`}><i style={{ width: `${Math.min(100, s.pct)}%` }} /></span>
          <p className="muted small" style={{ margin: 0 }}>
            {s.pct}% of the {minText(pol.resolutionMin)} resolution time used ({pol.clock24x7 ? "24x7" : "business hours"}) · due {when(s.resolutionDue, off)}
            {t.pausedMinutes || t.pausedSince ? ` · paused ${minText(t.pausedMinutes)}${t.pausedSince ? " so far, still paused" : ""} while awaiting customer` : ""}
          </p>
        </>
      )}

      <div className="cols">
        <section className="widget">
          <header>Details</header>
          <dl className="kv">
            <dt>Raised By</dt><dd>{t.requesterName} <span className="muted small">via {CHANNEL_LABEL[t.channel] ?? t.channel} · {when(t.createdAt, off)}</span></dd>
            <dt>Module</dt><dd>{t.module ? `${t.module.code} · ${t.module.name}` : "–"}</dd>
            <dt>Assignee</dt><dd>{t.assignee?.name ?? "Unassigned"}</dd>
            <dt>First Response</dt><dd>{t.firstResponseAt ? when(t.firstResponseAt, off) : "Not yet"} <span className="muted small">due {when(s.responseDue, off)}</span>{s.responseMet === false && <> <span className="loz late">Missed</span></>}</dd>
            {t.resolvedAt && <><dt>Resolved</dt><dd>{when(t.resolvedAt, off)}</dd></>}
            {!a.customer && <><dt>Hours Logged</dt><dd>{t.hoursLogged} h{t.contract ? <span className="muted small"> · from {t.contract.name}</span> : null}</dd></>}
            {t.contract && <><dt>Contract</dt><dd>{t.contract.name}</dd></>}
            {t.breachReason && <><dt>Breach Reason</dt><dd>{t.breachReason}</dd></>}
          </dl>
          {t.description && <p style={{ whiteSpace: "pre-wrap" }}>{t.description}</p>}
          <form action={updateTicketCc} className="form-row" style={{ marginTop: 8 }}>
            <input type="hidden" name="id" value={t.id} />
            <label className="small">CC List <input name="cc" defaultValue={t.ccEmails.join(", ")} size={40} disabled={!a.work && !a.reply} aria-label="CC List" /></label>
            {(a.work || a.reply) && <button className="btn small">Save</button>}
          </form>
        </section>

        {(a.work || next.length > 0) && (
          <section className="widget">
            <header>{a.customer ? "Your Action" : "Work the Ticket"}</header>
            <form action={updateTicket} className="stack">
              <input type="hidden" name="id" value={t.id} />
              <div className="form-row">
                {next.length > 0 && (
                  <label>Status{" "}
                    <select name="status" defaultValue={t.status}>
                      <option value={t.status}>{STATUS_LABEL[t.status]}</option>
                      {next.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
                    </select>
                  </label>
                )}
                {a.work && t.status !== "CONVERTED_TO_CR" && (
                  <>
                    <label>Priority <select name="priority" defaultValue={t.priority}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
                    <label>Assignee{" "}
                      <select name="assigneeId" defaultValue={t.assigneeId ?? ""}>
                        <option value="">Unassigned</option>
                        {members.map((m) => <option key={m.userId} value={m.userId}>{m.user.name}</option>)}
                      </select>
                    </label>
                  </>
                )}
              </div>
              {next.length > 0 && <label style={{ display: "flex", flexDirection: "column", alignItems: "stretch" }}>Note for the email (resolution note, information needed)<textarea name="note" rows={2} /></label>}
              {a.work && s.label === "Breached" && <label style={{ display: "flex", flexDirection: "column", alignItems: "stretch" }}>Breach Reason<input type="text" name="breachReason" defaultValue={t.breachReason ?? ""} /></label>}
              <div><button className="btn primary">Update</button></div>
              {a.customer && t.status === "RESOLVED" && <p className="muted small">Close it if the fix works, or reopen within 5 days of resolution.</p>}
            </form>
            {a.work && OPEN(t.status) && (
              <form action={logTicketHours} className="form-row" style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={t.id} />
                <label className="small">Log Hours <input type="number" name="hours" min={0.25} max={24} step={0.25} defaultValue={1} style={{ width: 70 }} /></label>
                <input name="note" placeholder="What was done (optional)" />
                <button className="btn small">Log</button>
              </form>
            )}
            {a.work && t.type !== "UAT_ISSUE" && OPEN(t.status) && (
              <div className="note" style={{ marginTop: 12 }}>
                <b>Is this a change, not a fault?</b> Convert it to a change request. The SLA stops, the CR goes to the Change Board for impact assessment and approval, and hours can come from the reserved pool.
                <form action={convertToCr} style={{ marginTop: 6 }}><input type="hidden" name="id" value={t.id} /><button className="btn">Convert to CR</button></form>
              </div>
            )}
          </section>
        )}
      </div>

      {!a.customer && (
        <div className="tabs" style={{ marginTop: 8 }}>
          <Link href={`/tickets/${t.ref}`} className={tab === "conversation" ? "on" : ""}>Conversation ({messages.length})</Link>
          <Link href={`/tickets/${t.ref}?tab=emails`} className={tab === "emails" ? "on" : ""}>Emails Sent ({emails.length})</Link>
        </div>
      )}

      {tab === "conversation" ? (
        <section id="conversation">
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.internal ? "int" : ""}`}>
              <header><b>{m.authorName}</b>{m.internal && <span className="loz risk">Internal Note</span>}<span style={{ marginLeft: "auto" }}>{when(m.at, off)}</span></header>
              <p>{m.body}</p>
            </div>
          ))}
          {a.reply && t.status !== "CONVERTED_TO_CR" && (
            <form action={postTicketMessage} className="widget stack">
              <input type="hidden" name="id" value={t.id} />
              <textarea name="body" rows={4} placeholder={a.customer && t.status === "AWAITING_CUSTOMER" ? "Reply with the information requested. The SLA clock restarts when you send." : "Write a reply"} aria-label="Reply" required />
              <div className="form-row">
                {!a.customer && <label className="small"><input type="checkbox" name="internal" /> Internal note (the customer cannot see it and gets no email)</label>}
                <span style={{ flex: 1 }} />
                <button className="btn primary">Send</button>
              </div>
            </form>
          )}
        </section>
      ) : (
        <section className="widget">
          <table>
            <thead><tr><th>Sent</th><th>Event</th><th>To</th><th>CC</th><th>Subject</th><th>Status</th></tr></thead>
            <tbody>
              {emails.map((m) => (
                <tr key={m.id}>
                  <td className="small">{when(m.at, off)}</td><td>{EVENT_LABEL[m.event] ?? m.event}</td>
                  <td className="small">{m.to.join(", ")}</td><td className="small">{m.cc.join(", ")}</td>
                  <td><details><summary>{m.subject}</summary><pre style={{ whiteSpace: "pre-wrap", font: "inherit" }}>{m.body}</pre></details></td>
                  <td><span className={`loz ${m.status === "DELIVERED" ? "done" : m.status === "FAILED" ? "late" : ""}`}>{m.status === "QUEUED" ? "Logged" : m.status}</span></td>
                </tr>
              ))}
              {!emails.length && <tr><td colSpan={6} className="muted">No emails yet.</td></tr>}
            </tbody>
          </table>
          <p className="muted small">Logged = no mail server configured (SMTP_URL), so the email is printed in the server log. Rules: <Link href="/tickets/emails">Email Notifications</Link>. Created {formatDate(t.createdAt)}.</p>
        </section>
      )}
    </>
  );
}
