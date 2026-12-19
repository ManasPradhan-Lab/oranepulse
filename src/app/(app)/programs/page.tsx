import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { closedPrograms, visiblePrograms } from "@/lib/queries";
import { rollup, rag, pct } from "@/lib/progress";
import { formatDate } from "@/lib/dates";
import { Rag, Bar } from "@/components/Shell";
import { canCreateProgram } from "@/lib/permissions";

export const metadata = { title: "Programs · Orane Pulse" };

type Prog = Awaited<ReturnType<typeof visiblePrograms>>[number];

// Manas (19 Dec): active programs on top; closed programs in their own section at the bottom. A closed program
// is left out of every other list and picker (allocation, switcher, dashboards), so this section is the way back to it.
export default async function Programs() {
  const user = await requireUser();
  const [scoped, closed] = await Promise.all([visiblePrograms(user), closedPrograms(user)]);
  const active = scoped.filter((p) => !p.closedAt);
  return (
    <>
      <div className="crumbs">Programs</div>
      <div className="page-head">
        <h1>Programs</h1>
        {canCreateProgram(user.orgRole) && <Link className="btn primary" href="/programs/new">+ New Program</Link>}
      </div>
      <section className="widget">
        <header>Active Programs <span className="muted">({active.length})</span></header>
        {active.length ? <ProgramTable programs={active} /> : <p className="muted">No active programs{user.focusProgramCode ? ` in ${user.focusProgramCode}` : ""}.</p>}
      </section>
      {closed.length > 0 && (
        <section className="widget programs-closed">
          <header>Closed Programs <span className="muted">({closed.length})</span></header>
          <ProgramTable programs={closed} closed />
        </section>
      )}
    </>
  );
}

function ProgramTable({ programs, closed = false }: { programs: Prog[]; closed?: boolean }) {
  return (
    <table>
      <thead><tr><th>No.</th><th>Program</th><th>Customer</th><th>Portfolio</th><th>Progress</th><th>Actual</th><th>Expected</th>{closed ? <th>Closed On</th> : <th>Overall</th>}</tr></thead>
      <tbody>
        {programs.map((p) => {
          const asOf = p.reportDate ?? new Date();
          const tasks = p.streams.flatMap((s) => s.modules.flatMap((m) => m.tasks));
          const r = rollup(tasks, asOf);
          return (
            <tr key={p.id}>
              <td>{p.number}</td>
              <td><Link href={`/programs/${p.code}`}>{p.name}</Link>{closed && <> <span className="loz done">Closed</span></>}</td>
              <td>{p.customer?.name}</td>
              <td>{p.portfolio.name}</td>
              <td><Bar actual={r.actual} expected={r.expected} /></td>
              <td>{pct(r.actual)}</td>
              <td>{pct(r.expected)}</td>
              {closed ? <td>{formatDate(p.closedAt)}</td> : <td><Rag r={rag(r.actual, r.expected, p.ragGreen, p.ragAmber)} /></td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
