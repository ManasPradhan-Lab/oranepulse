import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canOpenProgram, canImportPlan, canManageProgram, canCloneProgram, roleIn } from "@/lib/permissions";
import { canSeeProjectLog } from "@/lib/projectLog";
import { DeliveryLinks } from "@/components/delivery/ui";
import { rollup, rag, pct } from "@/lib/progress";
import { milestoneProgress, milestoneRag } from "@/lib/milestoneProgress";
import { getSetting } from "@/lib/settings";
import { Rag, Bar } from "@/components/Shell";

export default async function ProgramPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ cloned?: string }> }) {
  const { code } = await params;
  const { cloned } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({
    where: { code },
    include: {
      customer: true, portfolio: true,
      streams: { include: { modules: { include: { tasks: true }, orderBy: { code: "asc" } } } },
      milestones: { include: { tasks: true, stream: true }, orderBy: [{ due: "asc" }] },
      risks: true, dependencies: { where: { status: "OPEN" } },
    },
  });
  if (!p || !canOpenProgram(user, p.id)) notFound();
  const role = roleIn(user, p.id);
  const canImport = !!role && canImportPlan(role);
  const canManage = !!role && canManageProgram(role);
  const canLog = await canSeeProjectLog(user, p.id);
  const asOf = p.reportDate ?? new Date();
  const msMode = await getSetting(p.id, "milestone.progressSource");
  const all = p.streams.flatMap((s) => s.modules.flatMap((m) => m.tasks));
  const r = rollup(all, asOf);
  const R = (a: number, e: number) => rag(a, e, p.ragGreen, p.ragAmber);

  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › {p.code}</div>
      <div className="page-head">
        <h1>{p.number} · {p.name}</h1>
        <span className="actions">
          <Link className="btn" href={`/programs/${p.code}/grid`}>Plan Grid</Link>
          <Link className="btn" href={`/programs/${p.code}/timeline`}>Timeline</Link>
          <Link className="btn" href={`/programs/${p.code}/milestones`}>Milestones</Link>
          {canImport && <a className="btn" href={`/api/import/export?program=${encodeURIComponent(p.code)}`} download title="Excel of the whole plan with dropdowns, to edit and upload with Update Plan">Download Whole Programme</a>}
          {canImport && <Link className="btn" href={`/programs/${p.code}/update`} title="Upload the edited plan: it is checked and you approve the changes before saving">Update Plan</Link>}
          {canImport && <Link className="btn" href={`/programs/${p.code}/import`}>Import Plan</Link>}
          {canLog && <Link className="btn" href={`/programs/${p.code}/log`}>Project Log</Link>}
          {canManage && <Link className="btn" href={`/programs/${p.code}/setup`}>Setup</Link>}
          {canManage && <Link className="btn" href={`/programs/${p.code}/fields`}>Custom Fields</Link>}
          {canManage && <Link className="btn" href={`/programs/${p.code}/settings`}>Settings</Link>}
          {canCloneProgram(user.orgRole) && <Link className="btn" href={`/programs/${p.code}/clone`}>Clone Program</Link>}
        </span>
      </div>
      {cloned && <p className="notice ok">Cloned from {cloned.slice(0, 20)}. Check Setup and Settings, then the Plan Grid.</p>}
      <p className="muted">{p.customer?.name} · {p.portfolio.name} · As of {formatDate(asOf)}</p>
      <DeliveryLinks code={p.code} programId={p.id} role={roleIn(user, p.id)!} />

      <div className="tiles">
        <div className="tile"><label>Overall Progress</label><b>{pct(r.actual)}</b><span>Expected {pct(r.expected)}</span></div>
        <div className="tile"><label>Health</label><b><Rag r={R(r.actual, r.expected)} /></b><span>Variance {Math.round((r.actual - r.expected) * 100)} pts</span></div>
        <div className="tile"><label>Tasks Done</label><b>{r.done}/{r.count}</b><span>{r.late} late</span></div>
        <div className="tile"><label>Open Dependencies</label><b>{p.dependencies.length}</b><span>{p.risks.length} risks</span></div>
      </div>

      <section className="widget">
        <header>Streams and Modules</header>
        <table>
          <thead><tr><th>Stream / Module</th><th>Weight</th><th>Progress</th><th>Actual</th><th>Expected</th><th>Tasks</th><th>Health</th></tr></thead>
          <tbody>
            {p.streams.map((s) => {
              const sr = rollup(s.modules.flatMap((m) => m.tasks), asOf);
              return [
                <tr key={s.id} className="group">
                  <td><b>{s.name}</b></td><td>{s.weightPct}%</td><td><Bar actual={sr.actual} expected={sr.expected} /></td>
                  <td>{pct(sr.actual)}</td><td>{pct(sr.expected)}</td><td>{sr.done}/{sr.count}</td><td><Rag r={R(sr.actual, sr.expected)} /></td>
                </tr>,
                ...s.modules.filter((m) => m.tasks.length).map((m) => {
                  const mr = rollup(m.tasks, asOf);
                  return (
                    <tr key={m.id}>
                      <td className="indent"><Link href={`/programs/${p.code}/${m.code}`}>{m.code} · {m.name}</Link></td>
                      <td>{m.weightPct}%</td><td><Bar actual={mr.actual} expected={mr.expected} /></td>
                      <td>{pct(mr.actual)}</td><td>{pct(mr.expected)}</td><td>{mr.done}/{mr.count}</td><td><Rag r={R(mr.actual, mr.expected)} /></td>
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
      </section>

      <section className="widget">
        <header>Milestones</header>
        <table>
          <thead><tr><th>Code</th><th>Milestone</th><th>Stream</th><th>Due</th><th>Progress</th><th>Health</th></tr></thead>
          <tbody>
            {p.milestones.map((m) => {
              const mr = milestoneProgress(m, asOf, msMode, p.start);
              const href = `/programs/${p.code}/milestones/${m.id}`;
              return (
                <tr key={m.id}>
                  <td><Link href={href}>{m.code}</Link></td><td><Link href={href}>{m.name}</Link></td><td>{m.stream?.name}</td><td>{formatDate(m.due)}</td>
                  <td>{mr.source ? pct(mr.actual) : "–"}{mr.source === "MANUAL" && <span className="small muted"> typed</span>}</td><td><Rag r={milestoneRag(mr, p.ragGreen, p.ragAmber)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
