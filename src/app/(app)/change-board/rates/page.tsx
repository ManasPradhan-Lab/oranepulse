import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeMoney } from "@/lib/permissions";
import { saveRate } from "@/server/ams/admin-actions";
import { fmtMoney } from "@/server/ams/money";
import { Flash, ImportBox } from "@/components/ams/Bits";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions } from "@/server/masters/options";

export const metadata = { title: "Rate Card · Orane Pulse" };

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ e?: string; saved?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  // Cost rates are money: CEO, CFO, Admin, Portfolio and Program Managers (org role or a program role).
  if (![user.orgRole, ...user.memberships.map((m) => m.role)].some(canSeeMoney)) redirect("/change-board");
  const admin = user.orgRole === "ADMIN";
  const rates = await db.rateCard.findMany({ orderBy: [{ currency: "asc" }, { role: "asc" }] });
  return (
    <>
      <div className="crumbs"><Link href="/change-board">Change Board</Link> › Rate Card</div>
      <h1>Rate Card</h1>
      <p className="muted">Rates per hour. CR effort lines copy the role&apos;s rates for the program&apos;s currency when added. Customers see the price, never the cost rate. {admin ? "" : "Only Admin edits the rate card."}</p>
      <Flash e={sp.e} saved={sp.saved} msg={sp.msg} />
      {admin && <div className="toolbar"><span className="sp" /><ImportBox kind="rates" /></div>}
      <section className="widget" style={{ maxWidth: 820 }}>
        <table>
          <thead><tr><th>Role</th><th>Currency</th><th>Cost Rate</th><th>Bill Rate</th><th>Margin</th>{admin && <th />}</tr></thead>
          <tbody>
            {rates.map((r) => {
              const cost = Number(r.costRate), bill = Number(r.billRate);
              return admin ? (
                <tr key={r.id}>
                  <td colSpan={6}>
                    <form action={saveRate} className="form-row">
                      <input type="hidden" name="role" value={r.role} /><input type="hidden" name="currency" value={r.currency} />
                      <b style={{ minWidth: 240 }}>{r.role}</b><span style={{ width: 50 }}>{r.currency}</span>
                      <input name="costRate" type="number" min={0} step="any" defaultValue={cost} style={{ width: 100 }} aria-label="Cost rate" />
                      <input name="billRate" type="number" min={0} step="any" defaultValue={bill} style={{ width: 100 }} aria-label="Bill rate" />
                      <span className="muted small" style={{ width: 50 }}>{bill ? Math.round(((bill - cost) / bill) * 100) : 0}%</span>
                      <button className="btn small">Save</button><button className="btn small" name="delete" value="1">Remove</button>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={r.id}><td>{r.role}</td><td>{r.currency}</td><td>{fmtMoney(cost, r.currency)}</td><td>{fmtMoney(bill, r.currency)}</td><td>{bill ? Math.round(((bill - cost) / bill) * 100) : 0}%</td></tr>
              );
            })}
            {!rates.length && <tr><td colSpan={6} className="muted">No rates yet.</td></tr>}
          </tbody>
        </table>
        {admin && (
          <form action={saveRate} className="form-row" style={{ marginTop: 12 }}>
            <input name="role" placeholder="Role" required style={{ width: 240 }} />
            <MasterSelect name="currency" options={await getOptions("currency")} current="USD" blank="" aria-label="Currency" />
            <input name="costRate" type="number" min={0} step="any" placeholder="Cost" required style={{ width: 100 }} />
            <input name="billRate" type="number" min={0} step="any" placeholder="Bill" required style={{ width: 100 }} />
            <button className="btn primary">Add Role</button>
          </form>
        )}
      </section>
    </>
  );
}
