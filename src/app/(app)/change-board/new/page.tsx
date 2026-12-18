import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeMoney, isCustomer } from "@/lib/permissions";
import { programsFor } from "@/server/ams/data";
import { BILLING_LABEL, canRaiseCr, PRICING_LABEL } from "@/server/ams/change-board";
import { raiseCr } from "@/server/ams/cr-actions";
import { Flash } from "@/components/ams/Bits";

export const metadata = { title: "Raise Change Request · Orane Pulse" };

export default async function NewCrPage({ searchParams }: { searchParams: Promise<{ program?: string; source?: string; ref?: string; e?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = (await programsFor(user, "CHANGE_REQUESTS")).filter((p) => canRaiseCr(p.role));
  if (!progs.length) return <><h1>Raise Change Request</h1><p className="muted">Your role cannot raise change requests.</p></>;
  const p = progs.find((x) => x.id === sp.program) ?? progs[0];
  const cust = isCustomer(p.role), money = canSeeMoney(p.role);
  const modules = await db.module.findMany({ where: { stream: { programId: p.id } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } });
  return (
    <>
      <div className="crumbs"><Link href="/change-board">Change Board</Link> › New</div>
      <h1>{cust ? "Request a Change" : "Raise a Change Request"}</h1>
      <p className="muted">{cust ? "Orane estimates the effort and price, then sends it to you for approval." : "It goes through impact assessment, internal approval, customer approval and a change order before delivery."}</p>
      <Flash e={sp.e} />
      {progs.length > 1 && (
        <form method="get" className="toolbar">
          <label className="small">Program <select name="program" defaultValue={p.id}>{progs.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.name}</option>)}</select></label>
          <button className="btn">Change Program</button>
        </form>
      )}
      <section className="widget" style={{ maxWidth: 760 }}>
        <form action={raiseCr}>
          <input type="hidden" name="programId" value={p.id} />
          <label className="field"><span>What Is Changing</span><input type="text" name="title" required minLength={3} maxLength={200} /></label>
          <label className="field"><span>Why</span><textarea name="reason" rows={4} /></label>
          <div className="grid3">
            <label className="field"><span>Module</span><select name="moduleId" defaultValue=""><option value="">Not Sure</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
            {!cust && (
              <>
                <label className="field"><span>Source</span>
                  <select name="source" defaultValue={sp.source ?? "CUSTOMER_REQUEST"}><option value="CUSTOMER_REQUEST">Customer Request</option><option value="GAP">Gap</option><option value="MILESTONE">Milestone</option><option value="INTERNAL">Internal</option></select>
                </label>
                <label className="field"><span>Source Reference (Gap Code, Milestone)</span><input type="text" name="sourceRef" defaultValue={sp.ref ?? ""} /></label>
              </>
            )}
          </div>
          {money && (
            <div className="grid3">
              <label className="field"><span>Billing</span><select name="billing" defaultValue="BILLABLE">{Object.entries(BILLING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="field"><span>Pricing</span><select name="pricing" defaultValue="TM">{Object.entries(PRICING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
          )}
          <button className="btn primary">{cust ? "Send Request" : "Save as Draft"}</button>
        </form>
      </section>
    </>
  );
}
