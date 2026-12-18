import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_ROLES, canSeeMoney, isCustomer, ROLE_LABEL } from "@/lib/permissions";
import { programsFor, hoursUsedInMonth } from "@/server/ams/data";
import { canConfigureAms, canEditContracts } from "@/server/ams/tickets";
import { DEFAULT_SLA, minText } from "@/server/ams/sla";
import { decideHeldEmail, saveContract, saveEscalation, saveSla } from "@/server/ams/admin-actions";
import { fmtMoney } from "@/server/ams/money";
import { Flash, ImportBox, when } from "@/components/ams/Bits";
import { TicketTabs } from "@/components/ams/TicketTabs";

export const metadata = { title: "Contracts, SLA and Escalation · Orane Pulse" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ e?: string; saved?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = (await programsFor(user, "TICKETS")).filter((p) => !isCustomer(p.role));
  if (!progs.length) redirect("/tickets");
  const contracts = await db.amsContract.findMany({
    where: { programId: { in: progs.map((p) => p.id) } },
    include: { program: true, slaPolicies: true, escalation: { orderBy: { level: "asc" } }, heldEmails: { where: { status: "HELD" }, orderBy: { at: "desc" } } },
    orderBy: [{ program: { number: "asc" } }, { name: "asc" }],
  });
  const roleOf = new Map(progs.map((p) => [p.id, p.role]));
  const used = new Map(await Promise.all(contracts.map(async (c) => [c.id, await hoursUsedInMonth(c.id)] as const)));
  const now = new Date();
  const monthGone = now.getUTCDate() / new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const amsProgs = progs.filter((p) => p.type === "AMS" && canEditContracts(p.role));
  const config = progs.some((p) => canConfigureAms(p.role));

  return (
    <>
      <div className="crumbs"><Link href="/tickets">Tickets</Link> › Contracts, SLA and Escalation</div>
      <h1>Contracts, SLA and Escalation</h1>
      <TicketTabs on="/tickets/setup" customer={false} config={config} />
      <Flash e={sp.e} saved={sp.saved} msg={sp.msg} />
      {config && (
        <div className="toolbar">
          <span className="muted small">Import:</span>
          <ImportBox kind="contracts" label="Contracts" /><ImportBox kind="sla" label="SLA Policy" /><ImportBox kind="escalation" label="Escalation Matrix" />
        </div>
      )}
      {!contracts.length && <p className="muted">No AMS contract yet.</p>}

      {contracts.map((c) => {
        const role = roleOf.get(c.programId) ?? null;
        const money = !!role && canSeeMoney(role);
        const pool = c.reservedPerMonth + c.carryForward;
        const u = used.get(c.id) ?? 0;
        const pct = pool ? Math.round((u / pool) * 100) : 0;
        const pol = (p: string) => c.slaPolicies.find((x) => x.priority === p) ?? DEFAULT_SLA.find((x) => x.priority === p)!;
        const edit = canConfigureAms(role), editC = canEditContracts(role);
        return (
          <section key={c.id} className="widget">
            <header>{c.program.number} · {c.program.code} · {c.name} <span className="muted small">{c.slaTier}</span></header>
            <div className="tiles">
              <div className="tile"><label>Model</label><b style={{ fontSize: 18 }}>{c.model === "TICKET_PACK" ? "Ticket Pack" : "Reserved Hours"}</b><span>{c.reservedPerMonth} per month + {c.carryForward} carried forward</span></div>
              <div className="tile"><label>Used This Month</label><b>{u} h</b><span>of {pool} h</span></div>
              <div className="tile"><label>Balance</label><b>{Math.round((pool - u) * 10) / 10} h</b><span>{money && c.overageRate ? `overage ${fmtMoney(Number(c.overageRate), c.program.currency)} / h` : " "}</span></div>
              <div className="tile"><label>Coverage</label><b style={{ fontSize: 18 }}>{c.workDays.map((d) => DAYS[d]).join(", ")}</b><span>{c.dayStart} to {c.dayEnd} (UTC{c.utcOffsetMin >= 0 ? "+" : ""}{c.utcOffsetMin / 60}) · P1 24x7</span></div>
            </div>
            <p className="small">Reserved Hours Burn <span className={`slabar ${pct > 90 ? "R" : pct > 75 ? "A" : ""}`}><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
              <span className="muted">{pct}% used, {Math.round(monthGone * 100)}% of the month gone.{c.mailbox ? ` Inbound mailbox: ${c.mailbox}.` : ""}</span></p>

            <div className="cols">
              <form action={saveSla}>
                <input type="hidden" name="contractId" value={c.id} />
                <b>SLA Policy</b>
                <table>
                  <thead><tr><th>Priority</th><th>First Response (min)</th><th>Resolution (min)</th><th>Clock</th></tr></thead>
                  <tbody>
                    {["P1", "P2", "P3", "P4"].map((p) => {
                      const x = pol(p);
                      return (
                        <tr key={p}>
                          <td><b>{p}</b></td>
                          <td><input name={`${p}.response`} type="number" min={1} defaultValue={x.responseMin} disabled={!edit} style={{ width: 80 }} aria-label={`${p} response`} /> <span className="muted small">{minText(x.responseMin)}</span></td>
                          <td><input name={`${p}.resolution`} type="number" min={1} defaultValue={x.resolutionMin} disabled={!edit} style={{ width: 80 }} aria-label={`${p} resolution`} /> <span className="muted small">{minText(x.resolutionMin)}</span></td>
                          <td><select name={`${p}.clock`} defaultValue={x.clock24x7 ? "24x7" : "BH"} disabled={!edit} aria-label={`${p} clock`}><option value="24x7">24x7</option><option value="BH">Business Hours</option></select></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="muted small">The clock pauses while a ticket is Awaiting Customer. At Risk from 75% of the resolution time used.</p>
                {edit && <button className="btn">Save SLA Policy</button>}
              </form>
              <form action={saveEscalation}>
                <input type="hidden" name="contractId" value={c.id} />
                <b>Escalation Matrix</b>
                <table>
                  <thead><tr><th>Level</th><th>Who</th><th>Emails Go To</th><th>At % of SLA</th><th>Channel</th></tr></thead>
                  <tbody>
                    {c.escalation.map((e) => (
                      <tr key={e.id}>
                        <td><b>{e.level}</b></td>
                        <td><input name={`${e.level}.contact`} defaultValue={e.contact} disabled={!edit} size={14} aria-label={`${e.level} who`} /></td>
                        <td><select name={`${e.level}.role`} defaultValue={e.contactRole ?? ""} disabled={!edit} aria-label={`${e.level} role`}><option value="">Assignee Only</option>{ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></td>
                        <td><input name={`${e.level}.pct`} type="number" min={0} max={500} defaultValue={e.triggerPct} disabled={!edit} style={{ width: 64 }} aria-label={`${e.level} trigger`} /></td>
                        <td><input name={`${e.level}.channels`} defaultValue={e.channels} disabled={!edit} size={10} aria-label={`${e.level} channel`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="muted small">Each level is emailed once when the ticket reaches its %. L5 also emails the Customer Sponsor.</p>
                {edit && <button className="btn">Save Escalation Matrix</button>}
              </form>
            </div>

            {editC && (
              <details style={{ marginTop: 12 }}>
                <summary className="btn small">Edit Contract</summary>
                <ContractForm c={c} programs={[c.program]} money={money} />
              </details>
            )}

            {c.heldEmails.length > 0 && (
              <>
                <b style={{ display: "block", marginTop: 12 }}>Inbound Emails Held (Unknown Sender)</b>
                <table>
                  <thead><tr><th>Received</th><th>From</th><th>Subject</th><th /></tr></thead>
                  <tbody>
                    {c.heldEmails.map((h) => (
                      <tr key={h.id}>
                        <td className="small">{when(h.at, c.utcOffsetMin)}</td><td>{h.from}</td>
                        <td><details><summary>{h.subject || "(no subject)"}</summary><p style={{ whiteSpace: "pre-wrap" }}>{h.body}</p></details></td>
                        <td>
                          <form action={decideHeldEmail} className="form-row">
                            <input type="hidden" name="id" value={h.id} />
                            <button className="btn small primary" name="decision" value="ACCEPT">Accept as Ticket</button>
                            <button className="btn small" name="decision" value="REJECT">Reject</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        );
      })}

      {amsProgs.length > 0 && (
        <section className="widget">
          <header>New AMS Contract</header>
          <ContractForm programs={amsProgs} money={amsProgs.some((p) => canSeeMoney(p.role))} />
        </section>
      )}
    </>
  );
}

type C = { id: string; programId: string; name: string; slaTier: string; model: string; reservedPerMonth: number; carryForward: number; overageRate: unknown; utcOffsetMin: number; dayStart: string; dayEnd: string; workDays: number[]; holidays: Date[]; mailbox: string | null };

function ContractForm({ c, programs, money }: { c?: C; programs: { id: string; code: string; number: number }[]; money: boolean }) {
  return (
    <form action={saveContract} style={{ marginTop: 10 }}>
      <input type="hidden" name="id" value={c?.id ?? ""} />
      <div className="grid3">
        <label className="field"><span>Program</span>
          <select name="programId" defaultValue={c?.programId}>{programs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
        </label>
        <label className="field"><span>Contract Name</span><input type="text" name="name" defaultValue={c?.name ?? ""} required /></label>
        <label className="field"><span>SLA Tier</span><input type="text" name="slaTier" defaultValue={c?.slaTier ?? "Gold"} /></label>
        <label className="field"><span>Model</span>
          <select name="model" defaultValue={c?.model ?? "RESERVED_HOURS"}><option value="RESERVED_HOURS">Reserved Hours</option><option value="TICKET_PACK">Ticket Pack</option></select>
        </label>
        <label className="field"><span>Reserved Per Month</span><input type="number" name="reservedPerMonth" min={0} step="any" defaultValue={c?.reservedPerMonth ?? 0} /></label>
        <label className="field"><span>Carry Forward</span><input type="number" name="carryForward" min={0} step="any" defaultValue={c?.carryForward ?? 0} /></label>
        {money ? <label className="field"><span>Overage Rate (per Hour)</span><input type="number" name="overageRate" min={0} step="any" defaultValue={c?.overageRate ? String(c.overageRate) : ""} /></label> : <input type="hidden" name="overageRate" value={c?.overageRate ? String(c.overageRate) : ""} />}
        <label className="field"><span>UTC Offset (Minutes, EAT = 180, IST = 330)</span><input type="number" name="utcOffsetMin" defaultValue={c?.utcOffsetMin ?? 180} /></label>
        <label className="field"><span>Inbound Mailbox</span><input type="email" name="mailbox" defaultValue={c?.mailbox ?? ""} /></label>
        <label className="field"><span>Day Start</span><input type="text" name="dayStart" defaultValue={c?.dayStart ?? "09:00"} pattern="\d\d:\d\d" /></label>
        <label className="field"><span>Day End</span><input type="text" name="dayEnd" defaultValue={c?.dayEnd ?? "18:00"} pattern="\d\d:\d\d" /></label>
        <label className="field"><span>Holidays (YYYY-MM-DD, Comma Separated)</span><input type="text" name="holidays" defaultValue={(c?.holidays ?? []).map((d) => d.toISOString().slice(0, 10)).join(", ")} /></label>
      </div>
      <div className="form-row" style={{ marginBottom: 10 }}>
        <span className="small">Working Days</span>
        {DAYS.map((d, i) => <label key={d} className="small"><input type="checkbox" name="workDays" value={i} defaultChecked={(c?.workDays ?? [1, 2, 3, 4, 5]).includes(i)} /> {d}</label>)}
      </div>
      <button className="btn primary">{c ? "Save Contract" : "Create Contract"}</button>
      {!c && <span className="muted small"> Starts with the standard SLA policy and escalation matrix; edit them after.</span>}
    </form>
  );
}
