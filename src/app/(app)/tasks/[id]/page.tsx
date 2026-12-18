import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram } from "@/lib/permissions";
import { pct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";

const d = (x: Date | null) => x?.toISOString().slice(0, 10) ?? "–";

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const t = await db.task.findUnique({
    where: { id },
    include: {
      module: { include: { stream: { include: { program: true } } } }, milestone: true, parent: true,
      children: { orderBy: { sortOrder: "asc" } }, gaps: { include: { gap: true } },
    },
  });
  if (!t) notFound();
  const p = t.module.stream.program;
  if (!canOpenProgram(user, p.id)) notFound();
  return (
    <>
      <div className="crumbs">
        <Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › <Link href={`/programs/${p.code}/${t.module.code}`}>{t.module.code}</Link>
        {t.parent && <> › <Link href={`/tasks/${t.parent.id}`}>{t.parent.title}</Link></>} › {t.ref}
      </div>
      <h1>{t.title} <Lozenge s={t.status} /></h1>
      <div className="cols">
        <section className="widget">
          <header>Details</header>
          <dl className="kv">
            <dt>Reference</dt><dd>{t.ref ?? "–"}</dd>
            <dt>Owner</dt><dd>{t.ownerName ?? "–"}</dd>
            <dt>Side</dt><dd>{t.side}</dd>
            <dt>Milestone</dt><dd>{t.milestone ? `${t.milestone.code} · ${t.milestone.name}` : "–"}</dd>
            <dt>Planned</dt><dd>{d(t.plannedStart)} → {d(t.plannedEnd)}</dd>
            <dt>Actual</dt><dd>{d(t.actualStart)} → {d(t.actualEnd)}</dd>
            <dt>Complete</dt><dd>{pct(t.pctComplete)}</dd>
          </dl>
          {t.detail && <p>{t.detail}</p>}
        </section>
        <section className="widget">
          <header>Requirements (Gaps)</header>
          <ul>{t.gaps.map((g) => <li key={g.gapId}><b>{g.gap.gapCode}</b> {g.gap.title}</li>)}</ul>
          {!t.gaps.length && <p className="muted">No Gap linked.</p>}
          <header>Subtasks</header>
          <ul>{t.children.map((c) => <li key={c.id}><Link href={`/tasks/${c.id}`}>{c.ref ?? ""} {c.title}</Link> · {pct(c.pctComplete)}</li>)}</ul>
          {!t.children.length && <p className="muted">No subtasks.</p>}
        </section>
      </div>
    </>
  );
}
