// Customer portal landing (Overview): progress of the customer's programs, upcoming milestones and what is waiting
// on the customer. No money anywhere (customers never see cost, margin or rates).
import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { Rag, Bar } from "@/components/Shell";
import { loadPrograms } from "@/server/insight/data";
import { waitingOnCustomer } from "@/server/insight/waiting";
import { href } from "@/lib/insight/links";
import { depTitle } from "@/lib/insight/reports";

export async function CustomerOverview({ user }: { user: CurrentUser }) {
  const stats = await loadPrograms(user);
  const today = new Date();
  const w = await waitingOnCustomer(user, today);
  const soon = stats.flatMap((s) => s.milestones.filter((m) => m.due && m.due >= today && m.due.getTime() - today.getTime() < 120 * 864e5).map((m) => ({ m, s })))
    .sort((a, b) => a.m.due!.getTime() - b.m.due!.getTime()).slice(0, 10);
  return (
    <>
      <div className="crumbs">Overview</div>
      <h1>Welcome, {user.name.split(" ")[0]}</h1>
      <div className="tiles">
        {stats.map((s) => (
          <Link key={s.p.id} className="tile" href={href.program(s.p.code)}>
            <label>{s.p.name}</label><b>{pct(s.r.actual)} <Rag r={s.rag} /></b><span>Expected {pct(s.r.expected)} · {s.r.done}/{s.r.count} tasks done</span>
          </Link>
        ))}
        <Link className="tile" href="/waiting"><label>Waiting On You</label><b className={w.deps.length ? "late-text" : ""}>{w.deps.length + w.tasks.length}</b><span>{w.deps.length} dependencies · {w.tasks.length} tasks</span></Link>
      </div>
      <div className="cols">
        <section className="widget">
          <header>Streams</header>
          <table>
            <tbody>
              {stats.flatMap((s) => s.streams.map((st) => (
                <tr key={st.id}><td>{s.p.code} · {st.name}</td><td><Bar actual={st.r.actual} expected={st.r.expected} /></td><td className="num">{pct(st.r.actual)}</td><td><Rag r={st.rag} /></td></tr>
              )))}
            </tbody>
          </table>
        </section>
        <section className="widget">
          <header>Upcoming Milestones</header>
          <table>
            <tbody>
              {soon.map(({ m, s }) => (
                <tr key={m.id}><td><Link href={href.milestone(s.p.code, m.id)}>{m.ref ?? m.code} · {m.name}</Link></td><td className="nw">{formatDate(m.due)}</td><td className="num">{m.taskCount ? pct(m.r.actual) : "–"}</td><td><Rag r={m.rag} /></td></tr>
              ))}
              {!soon.length && <tr><td className="muted">No milestones in the next 120 days.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>
      <WaitingTable w={w} />
    </>
  );
}

export function WaitingTable({ w, limit = 15 }: { w: Awaited<ReturnType<typeof waitingOnCustomer>>; limit?: number }) {
  return (
    <section className="widget">
      <header>Waiting On You <span className="muted">({w.deps.length + w.tasks.length})</span></header>
      <table>
        <thead><tr><th>Ref</th><th>What</th><th>Program</th><th>Owner</th><th>Raised / Due</th><th>Age</th></tr></thead>
        <tbody>
          {w.deps.slice(0, limit).map((d) => (
            <tr key={d.id}>
              <td><Link href={href.dependency(d.program.code, d.id)}>{d.ref}</Link></td><td>{depTitle(d)}</td><td>{d.program.code}</td>
              <td>{d.customerOwner ?? d.owner ?? "–"}</td><td className="nw">{formatDate(d.raisedOn)}</td><td className={d.age > 30 ? "late-text" : ""}>{d.age} days</td>
            </tr>
          ))}
          {w.tasks.slice(0, limit).map((t) => (
            <tr key={t.id}>
              <td><Link href={href.task(t.id)}>{t.ref}</Link></td><td>{t.title}</td><td>{t.module.stream.program.code}</td>
              <td>{t.ownerName ?? "–"}</td><td className={`nw ${t.late ? "late-text" : ""}`}>{formatDate(t.plannedEnd)}</td><td>{t.late ? "Late" : "Due soon"}</td>
            </tr>
          ))}
          {!w.deps.length && !w.tasks.length && <tr><td colSpan={6} className="muted">Nothing is waiting on you.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
