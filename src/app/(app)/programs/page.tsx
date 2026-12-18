import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { visiblePrograms } from "@/lib/queries";
import { rollup, rag, pct } from "@/lib/progress";
import { Rag, Bar } from "@/components/Shell";
import { canCreateProgram } from "@/lib/permissions";

export const metadata = { title: "Programs · Orane Pulse" };

export default async function Programs() {
  const user = await requireUser();
  const progs = await visiblePrograms(user);
  return (
    <>
      <div className="crumbs">Programs</div>
      <div className="page-head">
        <h1>Programs</h1>
        {canCreateProgram(user.orgRole) && <Link className="btn primary" href="/programs/new">+ New Program</Link>}
      </div>
      <section className="widget">
        <table>
          <thead><tr><th>No.</th><th>Program</th><th>Customer</th><th>Portfolio</th><th>Progress</th><th>Actual</th><th>Expected</th><th>Overall</th></tr></thead>
          <tbody>
            {progs.map((p) => {
              const asOf = p.reportDate ?? new Date();
              const tasks = p.streams.flatMap((s) => s.modules.flatMap((m) => m.tasks));
              const r = rollup(tasks, asOf);
              return (
                <tr key={p.id}>
                  <td>{p.number}</td>
                  <td><Link href={`/programs/${p.code}`}>{p.name}</Link></td>
                  <td>{p.customer?.name}</td>
                  <td>{p.portfolio.name}</td>
                  <td><Bar actual={r.actual} expected={r.expected} /></td>
                  <td>{pct(r.actual)}</td>
                  <td>{pct(r.expected)}</td>
                  <td><Rag r={rag(r.actual, r.expected, p.ragGreen, p.ragAmber)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
