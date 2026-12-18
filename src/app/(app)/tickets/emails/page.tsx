import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { programsFor } from "@/server/ams/data";
import { canConfigureAms } from "@/server/ams/tickets";
import { effectiveRules, PLACEHOLDERS, RECIPIENT_ROLES } from "@/server/ams/email-rules";
import { saveEmailRule } from "@/server/ams/admin-actions";
import { Flash } from "@/components/ams/Bits";
import { TicketTabs } from "@/components/ams/TicketTabs";

export const metadata = { title: "Ticket Email Notifications · Orane Pulse" };

export default async function EmailRulesPage({ searchParams }: { searchParams: Promise<{ program?: string; e?: string; saved?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = (await programsFor(user, "TICKETS")).filter((p) => canConfigureAms(p.role));
  if (!progs.length) redirect("/tickets");
  const p = progs.find((x) => x.id === sp.program) ?? progs.find((x) => x.type === "AMS") ?? progs[0];
  const rules = effectiveRules(await db.ticketEmailRule.findMany({ where: { programId: p.id } }));
  const custom = new Set((await db.ticketEmailRule.findMany({ where: { programId: p.id }, select: { event: true } })).map((r) => r.event));
  const sent = await db.ticketEmail.groupBy({ by: ["event"], where: { ticket: { programId: p.id } }, _count: true });

  return (
    <>
      <div className="crumbs"><Link href="/tickets">Tickets</Link> › Email Notifications</div>
      <h1>Ticket Email Notifications</h1>
      <TicketTabs on="/tickets/emails" customer={false} config />
      <Flash e={sp.e} saved={sp.saved} />
      <form method="get" className="toolbar">
        <label className="small">Program <select name="program" defaultValue={p.id}>{progs.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.code}</option>)}</select></label>
        <button className="btn">Show</button>
        <span className="muted small">Recipients are roles resolved per ticket. Internal notes never email the customer. Subjects always start with [ticket number] so replies thread back.</span>
      </form>
      <p className="muted small">Placeholders: {PLACEHOLDERS.map((x) => `{${x}}`).join(" ")}</p>
      {rules.map((r) => (
        <section key={r.event} id={r.event} className="widget">
          <form action={saveEmailRule}>
            <input type="hidden" name="programId" value={p.id} />
            <input type="hidden" name="event" value={r.event} />
            <header style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <label><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> {r.label}</label>
              <span className="muted small" style={{ fontWeight: 400 }}>{r.when}</span>
              {custom.has(r.event) && <span className="loz prog">Customised</span>}
              <span className="muted small" style={{ marginLeft: "auto", fontWeight: 400 }}>{sent.find((x) => x.event === r.event)?._count ?? 0} sent</span>
            </header>
            <div className="grid2">
              <fieldset className="field" style={{ border: 0, padding: 0 }}><span>To</span>
                <div className="form-row">{RECIPIENT_ROLES.map((x) => <label key={x} className="small"><input type="checkbox" name="to" value={x} defaultChecked={r.to.includes(x)} /> {x}</label>)}</div>
              </fieldset>
              <fieldset className="field" style={{ border: 0, padding: 0 }}><span>CC</span>
                <div className="form-row">{RECIPIENT_ROLES.map((x) => <label key={x} className="small"><input type="checkbox" name="cc" value={x} defaultChecked={r.cc.includes(x)} /> {x}</label>)}</div>
              </fieldset>
            </div>
            <label className="field"><span>Subject</span><input type="text" name="subjectTpl" defaultValue={r.subjectTpl} /></label>
            <label className="field"><span>Body</span><textarea name="bodyTpl" rows={5} defaultValue={r.bodyTpl} /></label>
            <div className="form-row">
              <button className="btn primary">Save</button>
              {custom.has(r.event) && <button className="btn" name="reset" value="1">Reset to Default</button>}
            </div>
          </form>
        </section>
      ))}
    </>
  );
}
