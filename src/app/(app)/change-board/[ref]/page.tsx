import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canSeeMoney, isCustomer, ROLE_LABEL } from "@/lib/permissions";
import { crForUser, factsOf, limitsOf, totalsOf } from "@/server/ams/cr-data";
import {
  APPROVER_LABEL, BILLING_LABEL, canAssessCr, crActions, customerApprover, internalApprover, LIVE,
  PRICING_LABEL, SOURCE_LABEL, STAGE_LABEL, STAGE_TONE, STAGES, type Stage,
} from "@/server/ams/change-board";
import { addCrEffort, editCr, moveCr, removeCrEffort } from "@/server/ams/cr-actions";
import { fmtMoney, when } from "@/server/ams/money";
import { Flash, Ref } from "@/components/ams/Bits";

export async function generateMetadata({ params }: { params: Promise<{ ref: string }> }) {
  return { title: `${(await params).ref} · Change Board · Orane Pulse` };
}

export default async function CrPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { ref } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const { c, role } = await crForUser(ref, user);
  const cust = isCustomer(role), money = canSeeMoney(role);
  const cur = c.program.currency;
  const x = totalsOf(c);
  const L = await limitsOf(c.program);
  const facts = factsOf(c, L);
  const { actions, notes } = crActions(facts, role);
  const edit = canAssessCr(role) && ["DRAFT", "IMPACT_ASSESSMENT"].includes(c.stage);
  const off = ["REJECTED", "DEFERRED"].includes(c.stage);
  const idx = STAGES.indexOf((off ? c.offAtStage : c.stage) as (typeof STAGES)[number]);
  const [modules, milestones, rates, task] = await Promise.all([
    db.module.findMany({ where: { stream: { programId: c.programId } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
    db.milestone.findMany({ where: { programId: c.programId }, orderBy: [{ due: "asc" }], select: { id: true, code: true, name: true, due: true, stream: { select: { name: true } } } }),
    edit ? db.rateCard.findMany({ where: { currency: cur }, orderBy: { role: "asc" } }) : [],
    c.deliveryTaskId ? db.task.findUnique({ where: { id: c.deliveryTaskId }, select: { id: true, ref: true, pctComplete: true } }) : null,
  ]);
  const mod = modules.find((m) => m.id === c.moduleId);
  const ms = milestones.find((m) => m.id === c.milestoneId);
  const appr = (step: string) => c.approvals.filter((a) => a.step === step).at(-1);
  const contract = Number(c.program.contractValue ?? 0);
  const needComment = actions.some((a) => ["REJECTED", "DEFERRED"].includes(a.to) || (c.stage === "CUSTOMER_ACCEPTANCE" && a.to === "IN_DELIVERY"));

  return (
    <>
      <div className="crumbs"><Link href="/change-board">Change Board</Link> › {c.ref}</div>
      <p className="muted small" style={{ margin: "8px 0 0" }}>Change Request · {c.program.number} · {c.program.name}{mod ? ` · ${mod.code}` : ""} · {SOURCE_LABEL[c.source] ?? c.source}{c.sourceRef ? ` ${c.sourceRef}` : ""}</p>
      <h1><Ref r={c.ref} /> {c.title}</h1>
      <div className="form-row">
        <span className={`loz ${STAGE_TONE[c.stage as Stage]}`}>{STAGE_LABEL[c.stage as Stage]}</span>
        <span className="loz">{PRICING_LABEL[c.pricing]}</span><span className="loz">{BILLING_LABEL[c.billing]}</span>
      </div>
      <div className="stepper">
        {STAGES.filter((s) => s !== "CONTRACT_UPDATE" || c.billing === "BILLABLE").filter((s) => s !== "INVOICED" || c.billing === "BILLABLE").map((s) => {
          const j = STAGES.indexOf(s);
          return <span key={s} className={j < idx || (c.stage === "CLOSED" && j === idx) ? "d" : j === idx && !off ? "c" : ""}>{STAGE_LABEL[s]}</span>;
        })}
      </div>
      {off && <p className="note"><span className="loz late">{STAGE_LABEL[c.stage as Stage]}</span> at {STAGE_LABEL[c.offAtStage as Stage] ?? "–"}.</p>}
      <Flash e={sp.e} saved={sp.saved} />

      <div className="cols">
        <section className="widget">
          <header>Next Step</header>
          {notes.map((n) => <p key={n} className="muted small" style={{ margin: "0 0 6px" }}>{n}</p>)}
          {actions.length > 0 ? (
            <form action={moveCr} className="stack">
              <input type="hidden" name="id" value={c.id} />
              {actions.some((a) => a.kind === "CHANGE_ORDER") && (
                <label className="field"><span>Change Order Number</span><input type="text" name="changeOrderNo" required placeholder={`${c.program.code}-CO-01`} /></label>
              )}
              <label className="field"><span>Comment{needComment ? " (required to reject, defer or send back)" : " (goes into the history)"}</span><input type="text" name="comment" /></label>
              <div className="form-row">{actions.map((a) => <button key={a.to} className={`btn ${a.primary ? "primary" : ""}`} name="to" value={a.to}>{a.label}</button>)}</div>
            </form>
          ) : !notes.length && <p className="muted small">No action for your role at this stage.</p>}
          {c.stage === "CONTRACT_UPDATE" && money && <p className="muted small">Recording the change order adds {fmtMoney(x.price, cur)} to the contract value{ms ? ` and to milestone ${ms.code}` : ""}{c.scheduleImpactDays && ms ? `, moves ${ms.code} by ${c.scheduleImpactDays} days` : ""}, and adds a delivery task to the {mod?.code ?? "module"} plan.</p>}
        </section>

        <section className="widget">
          <header>{cust ? "Price and Impact" : "Financial Impact"}</header>
          <dl className="kv">
            <dt>Price</dt><dd><b>{fmtMoney(x.price, cur)}</b> <span className="muted small">{c.billing === "GOODWILL" || c.billing === "ABSORBED" ? "no charge" : c.pricing === "FIXED" ? "fixed price" : `${x.hours} h at the rate card`}{c.billing === "RESERVED_HOURS" ? " · drawn from reserved hours" : ""}</span></dd>
            {money && <><dt>Estimated Cost</dt><dd>{fmtMoney(x.cost, cur)}</dd>
              <dt>Margin</dt><dd>{x.margin == null ? "n/a" : <span className={`loz ${x.margin >= L.marginFloor ? "done" : "late"}`}>{x.margin}%</span>} <span className="muted small">floor {L.marginFloor}%</span></dd>
              <dt>Contract Value</dt><dd>{fmtMoney(contract, cur)} now{LIVE.includes(c.stage as Stage) && c.changeOrderNo ? " (includes this CR)" : c.billing === "BILLABLE" ? ` → ${fmtMoney(contract + x.price, cur)} once the change order is recorded` : ""}</dd></>}
            <dt>Schedule Impact</dt><dd>{c.scheduleImpactDays ? `+${c.scheduleImpactDays} days` : "None"}{c.impact ? ` · ${c.impact}` : ""}</dd>
            <dt>Billed With</dt><dd>{ms ? `${ms.code} · ${ms.name}${ms.due ? ` (due ${formatDate(ms.due)})` : ""}` : "Milestone not set"}</dd>
            {c.changeOrderNo && <><dt>Change Order</dt><dd>{c.changeOrderNo} · {formatDate(c.changeOrderAt)}</dd></>}
            {c.invoiceNo && <><dt>Invoice</dt><dd>{c.invoiceNo} · {fmtMoney(Number(c.invoiceAmount), cur)} · {formatDate(c.invoicedAt)}</dd></>}
            {task && <><dt>Delivery Task</dt><dd><Link href={`/tasks/${task.id}`}>{task.ref}</Link> · {Math.round(task.pctComplete * 100)}%</dd></>}
            {c.ticket && <><dt>From Ticket</dt><dd><Link href={`/tickets/${c.ticket.ref}`}>{c.ticket.ref}</Link></dd></>}
          </dl>
        </section>
      </div>

      <section className="widget" id="impact">
        <header>Impact Assessment</header>
        {edit ? (
          <form action={editCr}>
            <input type="hidden" name="id" value={c.id} />
            <div className="grid2">
              <label className="field"><span>What Is Changing</span><input type="text" name="title" defaultValue={c.title} required /></label>
              <label className="field"><span>Reason</span><input type="text" name="reason" defaultValue={c.reason ?? ""} /></label>
            </div>
            <div className="grid3">
              <label className="field"><span>Module</span><select name="moduleId" defaultValue={c.moduleId ?? ""}><option value="">Not Set</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
              <label className="field"><span>Bill Against Milestone</span><select name="milestoneId" defaultValue={c.milestoneId ?? ""}><option value="">Not Set</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}{m.stream ? ` (${m.stream.name})` : ""}</option>)}</select></label>
              <label className="field"><span>Schedule Impact (Days)</span><input type="number" name="scheduleImpactDays" min={0} defaultValue={c.scheduleImpactDays} /></label>
            </div>
            {money && (
              <div className="grid3">
                <label className="field"><span>Billing</span><select name="billing" defaultValue={c.billing}>{Object.entries(BILLING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label className="field"><span>Pricing</span><select name="pricing" defaultValue={c.pricing}>{Object.entries(PRICING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label className="field"><span>Fixed Price ({cur}, Fixed Price Only)</span><input type="number" name="fixedPrice" min={0} step="any" defaultValue={c.fixedPrice ? String(c.fixedPrice) : ""} /></label>
              </div>
            )}
            <label className="field"><span>Impact on Scope, Plan and Other Modules</span><input type="text" name="impact" defaultValue={c.impact ?? ""} placeholder="e.g. moves the EAM mobile release by 2 weeks" /></label>
            <button className="btn">Save Impact Assessment</button>
          </form>
        ) : (
          <dl className="kv">
            <dt>Reason</dt><dd>{c.reason ?? "–"}</dd>
            <dt>Requested By</dt><dd>{c.requestedByName} · {formatDate(c.createdAt)}</dd>
            <dt>Estimate</dt><dd>{x.hours ? `${x.hours} h` : "Not estimated yet"}</dd>
          </dl>
        )}
        <b style={{ display: "block", marginTop: 12 }}>Effort by Role</b>
        <table>
          <thead><tr><th>Role</th><th>Hours</th>{money && <th>Cost Rate</th>}{!cust && <th>Bill Rate</th>}{money && <th>Cost</th>}{c.pricing === "TM" && <th>Price</th>}{edit && <th />}</tr></thead>
          <tbody>
            {c.efforts.map((e) => (
              <tr key={e.id}>
                <td>{e.role}</td><td>{e.hours}</td>
                {money && <td>{fmtMoney(Number(e.costRate), cur)}</td>}{!cust && <td>{fmtMoney(Number(e.billRate), cur)}</td>}
                {money && <td>{fmtMoney(e.hours * Number(e.costRate), cur)}</td>}{c.pricing === "TM" && <td>{fmtMoney(e.hours * Number(e.billRate), cur)}</td>}
                {edit && <td><form action={removeCrEffort}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="effortId" value={e.id} /><button className="btn small">Remove</button></form></td>}
              </tr>
            ))}
            {!c.efforts.length && <tr><td colSpan={7} className="muted">No effort lines yet.</td></tr>}
          </tbody>
        </table>
        {edit && (
          rates.length ? (
            <form action={addCrEffort} className="form-row" style={{ marginTop: 8 }}>
              <input type="hidden" name="id" value={c.id} />
              <select name="role" aria-label="Role">{rates.map((r) => <option key={r.id} value={r.role}>{r.role}</option>)}</select>
              <input type="number" name="hours" min={0.5} step={0.5} defaultValue={8} style={{ width: 80 }} aria-label="Hours" />
              <button className="btn small">Add Effort</button>
            </form>
          ) : <p className="muted small">The rate card has no {cur} roles yet. Admin adds them under Change Board › Rate Card.</p>
        )}
      </section>

      <section className="widget">
        <header>Approvals</header>
        <dl className="kv">
          {([["INTERNAL", "Internal", APPROVER_LABEL[internalApprover(x.price, x.margin, L)]], ["CUSTOMER", "Customer", APPROVER_LABEL[customerApprover(x.price, L)]], ["ACCEPTANCE", "Acceptance", "After delivery"]] as const).map(([k, l, need]) => {
            const a = appr(k);
            return (
              <div key={k} style={{ display: "contents" }}>
                <dt>{l}</dt>
                <dd>{a ? <><span className="loz done">{a.decision === "RECORDED" ? "Recorded" : a.decision === "ACCEPTED" ? "Accepted" : "Approved"}</span> {a.approverName}{a.approverRole ? ` · ${ROLE_LABEL[a.approverRole]}` : ""} · {formatDate(a.at)}{a.comment ? ` · ${a.comment}` : ""}</> : k === "ACCEPTANCE" ? need : `Needs ${need}`}</dd>
              </div>
            );
          })}
        </dl>
        {money && <p className="muted small">Internal: up to {fmtMoney(L.dm, cur)} Delivery Manager, up to {fmtMoney(L.pgm, cur)} Program Manager, above that Portfolio Manager; below {L.marginFloor}% margin always Portfolio Manager. Customer: up to {fmtMoney(L.cpm, cur)} CPM, above that Customer Sponsor. {L.custom ? "Set for this program" : "Default limits"} (<Link href={`/programs/${c.program.code}/settings`}>Program Settings</Link>).</p>}
      </section>

      <section className="widget">
        <header>History</header>
        <table><tbody>{c.log.map((l) => <tr key={l.id}><td className="small" style={{ width: 170 }}>{when(l.at)}</td><td>{l.who}</td><td>{l.text}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
