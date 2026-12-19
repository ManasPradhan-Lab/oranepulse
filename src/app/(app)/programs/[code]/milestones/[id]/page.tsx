import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProgram, canView, roleIn } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { milestoneProgress, milestoneRag } from "@/lib/milestoneProgress";
import { getSetting } from "@/lib/settings";
import { Rag, Bar, Lozenge } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { saveMilestoneProgress } from "@/server/programs/actions";

export const metadata = { title: "Milestone · Orane Pulse" };

// One milestone: its progress (task roll-up or typed by hand) and the tasks behind it, home and linked.
export default async function MilestonePage({ params, searchParams }: { params: Promise<{ code: string; id: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { code, id } = await params;
  const { e, saved } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canView(role, "PLAN")) redirect(`/programs/${p.code}`);
  const m = await db.milestone.findFirst({
    where: { id: decodeURIComponent(id), programId: p.id },
    include: {
      stream: { select: { name: true } }, module: { select: { code: true, name: true } },
      tasks: { orderBy: [{ plannedEnd: "asc" }, { sortOrder: "asc" }], include: { module: { select: { code: true } } } },
    },
  });
  if (!m) notFound();
  const linked = await db.task.findMany({
    where: { links: { some: { placeType: "MILESTONE", placeId: m.id } }, NOT: { milestoneId: m.id } },
    orderBy: { plannedEnd: "asc" }, include: { module: { select: { code: true } } },
  });
  const edit = canManageProgram(role);
  const asOf = p.reportDate ?? new Date();
  const mode = await getSetting(p.id, "milestone.progressSource");
  const r = milestoneProgress(m, asOf, mode, p.start);
  const rows = [...m.tasks.map((t) => ({ t, home: true })), ...linked.map((t) => ({ t, home: false }))].filter(({ t }) => t.kind !== "SECTION");
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / <Link href={`/programs/${p.code}/milestones`}>Milestones</Link> / {m.code}</div>
      <div className="page-head"><h1>{m.code} · {m.name}</h1>
        <span className="actions"><Link className="btn" href={`/programs/${p.code}/milestones`}>All Milestones</Link><Link className="btn" href={`/programs/${p.code}/grid`}>Plan Grid</Link></span></div>
      <p className="muted">{m.stream?.name ?? "Program"}{m.module ? ` · ${m.module.code} ${m.module.name}` : ""} · {m.start ? `${formatDate(m.start)} to ` : "Due "}{formatDate(m.due) || "no date"}{m.ref ? ` · ${m.ref}` : ""}</p>
      {e && <p className="notice err">{e.slice(0, 200)}</p>}
      {saved && <p className="notice ok">{saved === "0" ? "No changes." : "Progress saved."}</p>}
      <div className="tiles">
        <div className="tile"><label>Progress</label><b>{r.source ? pct(r.actual) : "–"}</b><span>{r.source === "MANUAL" ? `Typed${m.manualPctAt ? ` ${formatDate(m.manualPctAt)}` : ""}` : r.source === "TASKS" ? "From the tasks" : "Nothing to measure yet"}</span></div>
        <div className="tile"><label>Expected</label><b>{r.source ? pct(r.expected) : "–"}</b><span>As of {formatDate(asOf)}</span></div>
        <div className="tile"><label>Health</label><b><Rag r={milestoneRag(r, p.ragGreen, p.ragAmber)} /></b><span>{r.source ? `Variance ${Math.round((r.actual - r.expected) * 100)} pts` : ""}</span></div>
        <div className="tile"><label>Tasks Done</label><b>{r.done}/{r.count}</b><span>{r.late} late{linked.length ? ` · ${linked.length} linked` : ""}</span></div>
      </div>
      {edit && (
        <form action={saveMilestoneProgress} className="widget">
          <header>Progress Typed By Hand</header>
          <input type="hidden" name="program" value={p.code} /><input type="hidden" name="id" value={m.id} />
          <p className="small muted">For a program already under way: type the % done when the tasks don&apos;t show it. Leave it empty to use the task roll-up{r.count ? ` (${pct(milestoneProgress({ ...m, manualPct: null }, asOf, mode, p.start).actual)} now)` : ""}. {mode === "TASKS" ? "This program uses it only while the milestone has no tasks." : "It wins over the tasks until you clear it."} <Link href={`/programs/${p.code}/settings`}>Settings</Link></p>
          <label>Manual % <input name="pct" defaultValue={m.manualPct != null ? Math.round(m.manualPct * 1000) / 10 : ""} size={6} className="search-inline" placeholder="e.g. 40" autoFocus /></label>{" "}
          <SubmitButton>Save Progress</SubmitButton>
        </form>
      )}
      <section className="widget">
        <header>Tasks ({rows.length})</header>
        <table>
          <thead><tr><th>Ref</th><th>Task</th><th>Module</th><th>Owner</th><th>Planned End</th><th>Status</th><th>%</th></tr></thead>
          <tbody>
            {rows.map(({ t, home }) => (
              <tr key={t.id}>
                <td className="nowrap"><Link href={`/tasks/${t.id}`}>{t.ref ?? "Open"}</Link></td>
                <td><Link href={`/tasks/${t.id}`}>{t.title}</Link>{!home && <span className="small muted"> · linked, counts on its home milestone</span>}</td>
                <td>{t.module.code}</td><td>{t.ownerName ?? ""}</td><td className="nowrap">{formatDate(t.plannedEnd)}</td>
                <td><Lozenge s={t.status} /></td><td className="nowrap"><Bar actual={t.pctComplete} expected={0} /> {pct(t.pctComplete)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="muted">No tasks on this milestone yet. Add them in the <Link href={`/programs/${p.code}/grid`}>Plan Grid</Link>, or type the progress above.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
