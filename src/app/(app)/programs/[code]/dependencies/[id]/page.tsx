// One dependency: details, escalation, tasks it blocks (search-to-link), Gaps, update log, Mark Received.
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { SIDE_LABEL, daysLate, depTitle, escalationLevel, neededBy } from "@/lib/delivery";
import { isCustomer } from "@/lib/permissions";
import { pct } from "@/lib/progress";
import { programPage } from "@/server/delivery/context";
import { asOf, escalationRules } from "@/server/delivery/escalation";
import { notesOf } from "@/server/delivery/log";
import { addNote } from "@/server/delivery/notes";
import { linkDependencyTask, setDependencyStatus, unlinkDependencyTask, updateDependency } from "@/server/delivery/dependencies";
import { Flash, NotesPanel, ProgramTabs } from "@/components/delivery/ui";
import { DepFields } from "@/components/delivery/DepForm";
import { TaskPicker } from "@/components/delivery/TaskPicker";
import { Lozenge } from "@/components/Shell";

export default async function DependencyPage({ params, searchParams }: { params: Promise<{ code: string; id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { code, id } = await params;
  const sp = await searchParams;
  const { program, may, user } = await programPage(code, "dependencies");
  const d = await db.dependency.findUnique({
    where: { id: decodeURIComponent(id) },
    include: { ownerUser: { select: { name: true } }, tasks: { include: { task: { include: { module: true } } } } },
  });
  if (!d || d.programId !== program.id) notFound();
  const today = asOf(program);
  const [rules, notes, gaps] = await Promise.all([
    escalationRules(program.id), notesOf("DEPENDENCY", d.id),
    db.gap.findMany({ where: { gapCode: { in: d.linkedGapCodes }, frd: { module: { stream: { programId: program.id } } } }, select: { id: true, gapCode: true, title: true, stage: true } }),
  ]);
  const lead = may.settings.estimateLeadDays;
  const lv = escalationLevel(d, rules, today, lead), late = daysLate(d, today, lead), need = neededBy(d, lead);
  const canChange = may.dep.edit || (may.dep.ownOnly && d.ownerId === user.id);
  const canNote = canChange || (may.customer && d.ownerSide === "CUSTOMER");
  const members = canChange
    ? (await db.membership.findMany({ where: { programId: program.id }, include: { user: { select: { id: true, name: true } } } })).filter((m) => !isCustomer(m.role)).map((m) => m.user)
    : [];

  return (
    <>
      <ProgramTabs program={program} may={may} on="dependencies" />
      <div className="crumbs"><Link href={`/programs/${program.code}/dependencies`}>Dependencies</Link> › {d.ref}</div>
      <h1>{d.ref} <span className={`loz ${d.status === "OPEN" ? "risk" : "done"}`}>{d.status === "OPEN" ? "Open" : "Closed"}</span>{lv && <span className="loz late">Escalated {lv.level}</span>}</h1>
      <p style={{ margin: "4px 0" }}>{depTitle(d)}</p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="cols">
        <section className="widget">
          <header>Details</header>
          <dl className="kv">
            <dt>Owner Side</dt><dd>{SIDE_LABEL[(d.ownerSide ?? "INTERNAL") as keyof typeof SIDE_LABEL] ?? d.ownerSide}</dd>
            <dt>Request</dt><dd>{d.requestType ?? "–"}</dd>
            <dt>Stream / Module</dt><dd>{[d.stream, d.module].filter(Boolean).join(" · ") || "–"}</dd>
            <dt>Our Owner</dt><dd>{d.ownerUser?.name ?? d.internalOwner ?? "–"}</dd>
            <dt>Customer Owner</dt><dd>{d.customerOwner ?? "–"}</dd>
            <dt>Raised</dt><dd>{formatDate(d.raisedOn) || "–"}</dd>
            <dt>Needed By</dt><dd>{formatDate(need.date) || "–"}{need.estimated && ` (estimated: raised + ${lead} days)`}</dd>
            <dt>Days Late</dt><dd style={{ color: late ? "var(--r)" : undefined }}>{late || "Not late"}</dd>
            <dt>Escalation</dt><dd>{lv ? `${lv.level} · notify ${lv.notify}` : "–"}</dd>
            {d.closedOn && <><dt>Closed</dt><dd>{formatDate(d.closedOn)}</dd></>}
            {d.itemsCovered && <><dt>Items Covered</dt><dd className="pre">{d.itemsCovered}</dd></>}
          </dl>
          {canChange && (
            <form action={setDependencyStatus} className="form-row" style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={d.id} />
              <input type="hidden" name="status" value={d.status === "OPEN" ? "CLOSED" : "OPEN"} />
              <input name="comment" placeholder={d.status === "OPEN" ? "What was received (optional)" : "Why reopen (optional)"} maxLength={500} style={{ flex: 1 }} />
              <button className={`btn ${d.status === "OPEN" ? "primary" : ""}`}>{d.status === "OPEN" ? "Mark Received" : "Reopen"}</button>
            </form>
          )}
        </section>
        <section className="widget">
          <header>Blocks Tasks</header>
          <table><tbody>
            {d.tasks.map(({ task: t }) => (
              <tr key={t.id}>
                <td><Link href={`/tasks/${t.id}`}>{t.ref}</Link></td><td>{t.module.code} · {t.title}</td><td>{pct(t.pctComplete)}</td><td><Lozenge s={t.status} /></td>
                <td>{canChange && <form action={unlinkDependencyTask}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="taskId" value={t.id} /><button className="btn sm" title="Unlink">✕</button></form>}</td>
              </tr>
            ))}
          </tbody></table>
          {!d.tasks.length && <p className="muted">No task linked.</p>}
          {canChange && (
            <form action={linkDependencyTask} className="form-row" style={{ marginTop: 8 }}>
              <input type="hidden" name="id" value={d.id} />
              <TaskPicker programId={program.id} />
              <button className="btn">Link Task</button>
            </form>
          )}
          <header style={{ marginTop: 14 }}>Blocks Gaps</header>
          <ul className="log">
            {d.linkedGapCodes.map((c) => {
              const g = gaps.find((x) => x.gapCode === c);
              return <li key={c}>{g && may.req.view ? <Link href={`/programs/${program.code}/requirements/${encodeURIComponent(g.id)}`}><b>{c}</b></Link> : <b>{c}</b>} {g?.title}</li>;
            })}
          </ul>
          {!d.linkedGapCodes.length && <p className="muted">None.</p>}
        </section>
      </div>
      <NotesPanel notes={notes} legacy={d.log} action={addNote} hidden={{ entity: "DEPENDENCY", entityId: d.id }} canAdd={canNote} />
      {canChange && (
        <details className="widget">
          <summary className="btn">Edit Dependency</summary>
          <form action={updateDependency} className="grid2" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={d.id} />
            <DepFields d={d} members={members} />
            <div><button className="btn primary">Save</button></div>
          </form>
        </details>
      )}
    </>
  );
}
