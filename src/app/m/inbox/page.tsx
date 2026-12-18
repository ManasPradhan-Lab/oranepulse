import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { inboxFor } from "@/server/insight/inbox";

export const metadata = { title: "Inbox · Pulse" };

export default async function MobileInbox() {
  const user = await requireUser();
  const items = await inboxFor(user, new Date());
  return (
    <>
      <h1>Inbox</h1>
      <p className="muted small">Approvals, escalations, new assignments and what is waiting on you.</p>
      {items.length ? items.map((i, n) => (
        <Link key={n} href={i.href} className="mb-card">
          <div className="t">{i.text}</div>
          <div className="s"><span className={`loz ${i.kind === "Escalation" ? "late" : i.kind === "Approval" ? "risk" : ""}`}>{i.kind}</span><span>{i.sub}</span>{i.at && <span>{formatDate(i.at)}</span>}</div>
        </Link>
      )) : <p className="mb-empty">All clear.</p>}
    </>
  );
}
