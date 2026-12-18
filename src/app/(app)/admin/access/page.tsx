import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_ROLES, canGrant, ROLE_LABEL } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { decideAccess } from "@/server/access/actions";
import { deciderRole } from "@/server/access/rules";

export const metadata = { title: "Access Requests · Orane Pulse" };

const ESCALATE_DAYS = 3; // auth note: waiting 3 days escalates to the Portfolio Manager
const ageDays = (d: Date) => Math.floor((Date.now() - d.getTime()) / 864e5);

export default async function AccessRequestsPage() {
  const user = await requireUser();
  if (!["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole) && !user.memberships.some((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR")) redirect("/");

  const all = await db.accessRequest.findMany({ include: { program: true, decidedBy: true }, orderBy: { createdAt: "desc" }, take: 200 });
  // Only requests this user may decide (or has decided) are listed.
  const rows = [];
  for (const r of all) {
    const g = deciderRole(user, r.programId);
    const side = r.side as "ORANE" | "CUSTOMER" | "CONTRACTOR";
    const grantable = g ? ALL_ROLES.filter((x) => canGrant(g, x, side)) : [];
    if (grantable.length || r.decidedById === user.id) rows.push({ r, grantable: grantable as Role[] });
  }
  const pending = rows.filter((x) => x.r.status === "PENDING");
  const done = rows.filter((x) => x.r.status !== "PENDING").slice(0, 30);

  return (
    <>
      <div className="crumbs">Admin › Access Requests</div>
      <h1>Access Requests</h1>
      <section className="widget">
        <header>Waiting for You <span className="muted">({pending.length})</span></header>
        <table>
          <thead><tr><th>Person</th><th>Side</th><th>Program</th><th>Reason</th><th>Asked</th><th>Grant Role</th><th /></tr></thead>
          <tbody>
            {pending.map(({ r, grantable }) => {
              const days = ageDays(r.createdAt);
              return (
                <tr key={r.id}>
                  <td><b>{r.name}</b><br /><span className="muted small">{r.email}</span></td>
                  <td>{r.side === "ORANE" ? "Orane" : r.side === "CUSTOMER" ? "Customer" : "Contractor"}</td>
                  <td>{r.program ? `${r.program.number} · ${r.program.code}` : <span className="loz risk">Unknown Program</span>}</td>
                  <td className="small">{r.reason}</td>
                  <td>{formatDate(r.createdAt)}{days >= ESCALATE_DAYS && <><br /><span className="loz late">Waiting {days} Days</span></>}</td>
                  <td colSpan={2}>
                    <form action={decideAccess} className="form-row">
                      <input type="hidden" name="id" value={r.id} />
                      <select name="role" defaultValue={grantable.includes(r.roleWanted) ? r.roleWanted : grantable[0]} disabled={!r.program}>
                        {grantable.map((x) => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}
                      </select>
                      <input name="comment" placeholder="Note (optional)" />
                      <button className="btn primary" name="decision" value="APPROVE" disabled={!r.program}>Approve</button>
                      <button className="btn" name="decision" value="REJECT">Reject</button>
                    </form>
                    {!grantable.includes(r.roleWanted) && <span className="muted small">Asked for {ROLE_LABEL[r.roleWanted]}, which needs a Portfolio Manager or Admin.</span>}
                  </td>
                </tr>
              );
            })}
            {!pending.length && <tr><td colSpan={7} className="muted">Nothing waiting.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="widget">
        <header>Recently Decided</header>
        <table>
          <thead><tr><th>Person</th><th>Program</th><th>Role</th><th>Decision</th><th>By</th><th>On</th></tr></thead>
          <tbody>
            {done.map(({ r }) => (
              <tr key={r.id}>
                <td>{r.name} <span className="muted small">{r.email}</span></td>
                <td>{r.program?.code}</td><td>{ROLE_LABEL[r.roleWanted]}</td>
                <td><span className={`loz ${r.status === "APPROVED" ? "done" : "late"}`}>{r.status}</span></td>
                <td>{r.decidedBy?.name}</td><td>{formatDate(r.decidedAt)}</td>
              </tr>
            ))}
            {!done.length && <tr><td colSpan={6} className="muted">None yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
