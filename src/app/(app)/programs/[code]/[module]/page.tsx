import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canOpenProgram } from "@/lib/permissions";
import { rollup, pct, expectedPct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";

const d = (x: Date | null) => formatDate(x);

export default async function ModulePage({ params }: { params: Promise<{ code: string; module: string }> }) {
  const { code, module } = await params;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code } });
  if (!p || !canOpenProgram(user, p.id)) notFound();
  const m = await db.module.findFirst({
    where: { code: module, stream: { programId: p.id } },
    include: { stream: true, tasks: { orderBy: { sortOrder: "asc" }, include: { milestone: true } } },
  });
  if (!m) notFound();
  const asOf = p.reportDate ?? new Date();
  const r = rollup(m.tasks, asOf);
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › {m.stream.name} › {m.code}</div>
      <h1>{m.name}</h1>
      <p className="muted">Progress {pct(r.actual)} vs expected {pct(r.expected)} · {r.done}/{r.count} tasks done · {r.late} late</p>
      <section className="widget">
        <table className="grid">
          <thead><tr><th>Ref</th><th>Task</th><th>Owner</th><th>MS</th><th>Start</th><th>End</th><th>%</th><th>Status</th></tr></thead>
          <tbody>
            {m.tasks.map((t) => {
              const late = t.kind !== "SECTION" && t.pctComplete < 1 && t.plannedEnd && t.plannedEnd < asOf;
              const behind = t.kind !== "SECTION" && t.pctComplete < expectedPct(t, asOf) - 0.15;
              return t.kind === "SECTION" ? (
                <tr key={t.id} className="group"><td /><td colSpan={7}><b>{t.title}</b></td></tr>
              ) : (
                <tr key={t.id}>
                  <td><Link href={`/tasks/${t.id}`}>{t.ref}</Link></td>
                  <td className={t.depth > 1 ? "indent2" : "indent"}><Link href={`/tasks/${t.id}`}>{t.title}</Link></td>
                  <td>{t.ownerName}</td><td>{t.milestone?.code}</td>
                  <td>{d(t.plannedStart)}</td><td>{d(t.plannedEnd)}</td><td>{pct(t.pctComplete)}</td>
                  <td><Lozenge s={late ? "LATE" : behind ? "ON_HOLD" : t.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
