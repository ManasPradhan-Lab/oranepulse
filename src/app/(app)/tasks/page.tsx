import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { taskList, WHEN, type SP } from "@/server/tasks/list";
import { pct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";
import { TagChips } from "@/components/tags/TagChips";
import "@/styles/tags.css";

export const metadata = { title: "Tasks · Orane Pulse" };

// Tasks across programs (Manas: one master task table per program; this page reads all of them at once).
// My Tasks = tasks I lead, co-own or am assigned to; All Tasks = every task in programs whose plan I can see.
export default async function TasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const { view, when, take, q, tag, programs, rows, total, today } = await taskList(user, sp);
  const link = (o: Partial<SP>) => { const u = new URLSearchParams(); const m = { view, program: sp.program, when, q: q || undefined, tag: tag || undefined, ...o }; for (const [k, v] of Object.entries(m)) if (v) u.set(k, String(v)); return `/tasks?${u}`; };
  const isLate = (t: (typeof rows)[number]) => t.status !== "COMPLETE" && !!t.plannedEnd && t.plannedEnd < today;
  return (
    <>
      <div className="page-head"><h1>Tasks</h1><span className="muted small">{programs.length === 1 ? `${programs[0].number} · ${programs[0].name}.` : "Across your programs."} Open a task to update it; edit many at once in a program&apos;s Plan Grid.</span></div>
      <nav className="tabs" aria-label="Task lists">
        <Link className={view === "mine" ? "on" : ""} href={link({ view: "mine" })} aria-current={view === "mine" ? "page" : undefined}>My Tasks</Link>
        <Link className={view === "all" ? "on" : ""} href={link({ view: "all" })} aria-current={view === "all" ? "page" : undefined}>All Tasks</Link>
      </nav>
      <form className="filters" action="/tasks">
        <input type="hidden" name="view" value={view} />
        {tag && <input type="hidden" name="tag" value={tag} />}
        {programs.length > 1 && (
          <select name="program" defaultValue={sp.program ?? ""} aria-label="Program">
            <option value="">All Programs</option>{programs.map((p) => <option key={p.id} value={p.code}>{p.number} · {p.name}</option>)}
          </select>
        )}
        <select name="when" defaultValue={when} aria-label="Which tasks">{Object.entries(WHEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input data-screen-search name="q" defaultValue={q} placeholder="Ref, task, owner or #tag (press /)" aria-label="Search tasks" />
        <button className="btn sm">Show</button>
        {tag && <span className="small">Tagged <b>#{tag}</b> · <Link href={link({ tag: undefined })}>Clear</Link></span>}
        <span className="grow" />
        <span className="small muted">{total.toLocaleString()} task{total === 1 ? "" : "s"}</span>
        <a className="btn sm" href={`/api/tasks/export?${new URLSearchParams({ view, when, ...(sp.program ? { program: sp.program } : {}), ...(q ? { q } : {}), ...(tag ? { tag } : {}) })}`}>Export to Excel</a>
      </form>
      <section className="widget">
        <div className="scroll-x">
          <table>
            <thead><tr><th>Ref</th><th>Task</th><th>Program</th><th>Module</th><th>MS</th><th>Owner</th><th>Planned End</th><th>%</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap"><Link href={`/tasks/${encodeURIComponent(t.id)}`}>{t.ref ?? "–"}</Link></td>
                  <td><Link href={`/tasks/${encodeURIComponent(t.id)}`}>{t.title}</Link><TagChips tags={t.tags.map((x) => x.tag)} />{t._count.waitsOn > 0 && <> <span className="loz risk" title="Open blockers">Waiting {t._count.waitsOn}</span></>}</td>
                  <td className="nowrap">{t.module.stream.program.number}</td>
                  <td><Link href={`/programs/${t.module.stream.program.code}/grid?module=${encodeURIComponent(t.module.code)}`}>{t.module.code}</Link></td>
                  <td>{t.milestone?.code ?? ""}</td>
                  <td>{t.assignees.length > 1 ? t.assignees.map((a) => a.user.name).join(", ") : t.owner?.name ?? t.ownerName ?? ""}</td>
                  <td className={`nowrap ${isLate(t) ? "late-text" : ""}`}>{t.plannedEnd ? formatDate(t.plannedEnd) : ""}</td>
                  <td>{pct(t.pctComplete)}</td>
                  <td><Lozenge s={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p className="muted">{view === "mine" ? "No tasks of yours match. Try All Tasks or another filter." : "No tasks match."}</p>}
        {total > rows.length && <p><Link className="btn sm" href={link({ take: String(take + 500) })}>Show {Math.min(500, total - rows.length)} More</Link> <span className="small muted">Showing {rows.length} of {total.toLocaleString()}.</span></p>}
      </section>
    </>
  );
}
