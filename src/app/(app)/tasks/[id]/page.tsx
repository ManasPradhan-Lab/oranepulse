import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, canEditItem, roleIn } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { DateInput } from "@/components/DateInput";
import { updateTask } from "@/server/tasks/actions";
import { pct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";

const d = (x: Date | null) => formatDate(x) || "–";

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { id } = await params;
  const { e, saved } = await searchParams;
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
  const role = roleIn(user, p.id);
  const editable = t.kind !== "SECTION" && !!role && canEditItem(role, "PLAN", t.ownerId === user.id || t.coOwnerId === user.id);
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
        {editable && (
          <section className="widget">
            <header>Update Task</header>
            {e && <p className="err">{e.slice(0, 120)}</p>}
            {saved && !e && <p className="ok small">Saved.</p>}
            <form action={updateTask} className="stack">
              <input type="hidden" name="id" value={t.id} />
              <div className="form-row">
                <label>Status{" "}
                  <select name="status" defaultValue={t.status}>
                    <option value="NOT_STARTED">Not Started</option><option value="IN_PROGRESS">In Progress</option>
                    <option value="ON_HOLD">On Hold</option><option value="COMPLETE">Complete</option>
                  </select>
                </label>
                <label>% Complete <input name="pct" type="number" min={0} max={100} step={5} defaultValue={Math.round(t.pctComplete * 100)} style={{ width: 70 }} /></label>
              </div>
              <div className="form-row">
                <DateInput name="plannedStart" label="Planned Start " defaultValue={t.plannedStart} />
                <DateInput name="plannedEnd" label="Planned End " defaultValue={t.plannedEnd} />
              </div>
              <div className="form-row">
                <DateInput name="actualStart" label="Actual Start " defaultValue={t.actualStart} />
                <DateInput name="actualEnd" label="Actual End " defaultValue={t.actualEnd} />
              </div>
              <p className="muted small">Dates: type 1812 for 18 Dec this year, 181227 for 2027, T for today.</p>
              <div><button className="btn primary">Save</button></div>
            </form>
          </section>
        )}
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
