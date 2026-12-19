import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProgram, canSeeMoney, canView, roleIn } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { milestoneProgress, milestoneRag } from "@/lib/milestoneProgress";
import { getSetting } from "@/lib/settings";
import { Rag, Bar } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { saveMilestones } from "@/server/programs/actions";

export const metadata = { title: "Milestones · Orane Pulse" };

export default async function MilestonesPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { code } = await params;
  const { e, saved } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canView(role, "PLAN")) redirect(`/programs/${p.code}`);
  const edit = canManageProgram(role);
  const money = canSeeMoney(role);
  const ms = await db.milestone.findMany({
    where: { programId: p.id }, orderBy: [{ due: "asc" }, { code: "asc" }],
    include: { stream: { select: { name: true } }, tasks: { select: { kind: true, plannedStart: true, plannedEnd: true, pctComplete: true } } },
  });
  const asOf = p.reportDate ?? new Date();
  const mode = await getSetting(p.id, "milestone.progressSource");
  // weight: set % if given; else share of milestone value; else equal share (Manas: default = value share, total 100%)
  const totalValue = ms.reduce((s, m) => s + Number(m.value ?? 0), 0);
  // set weights are kept; the rest of 100% is shared by the others, by value (or equally when no values)
  const setSum = ms.reduce((s, m) => s + (m.weightPct ?? 0), 0);
  const unset = ms.filter((m) => m.weightPct == null);
  const unsetValue = unset.reduce((s, m) => s + Number(m.value ?? 0), 0);
  const rest = Math.max(0, 100 - setSum);
  const eff = ms.map((m) => m.weightPct ?? (unsetValue > 0 ? (Number(m.value ?? 0) / unsetValue) * rest : rest / Math.max(1, unset.length)));
  const total = eff.reduce((a, b) => a + b, 0);
  const href = (id: string) => `/programs/${p.code}/milestones/${id}`;
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Milestones</div>
      <div className="page-head"><h1>{p.number} · Milestones</h1>
        <Link className="btn" href={`/programs/${p.code}/timeline`}>Timeline</Link><Link className="btn" href={`/programs/${p.code}/grid`}>Plan Grid</Link></div>
      {e && <p className="notice err">{e.slice(0, 200)}</p>}
      {saved && <p className="notice ok">{saved === "0" ? "No changes." : `Saved ${saved} milestone change(s).`}</p>}
      <p className={`small ${Math.abs(total - 100) > 0.5 ? "err" : "muted"}`}>
        Weights total {total.toFixed(1)}%{Math.abs(total - 100) > 0.5 ? " (should be 100%)" : ""}. An empty weight takes a share of what is left of 100%, by milestone value{totalValue ? "" : " (no values set, so equally)"}. Type a Manual % where the tasks don&apos;t show the progress yet; {mode === "TASKS" ? "it is used only while the milestone has no tasks" : "it wins over the tasks until you clear it"} (<Link href={`/programs/${p.code}/settings`}>Settings</Link>).
      </p>
      <form action={saveMilestones}>
        <input type="hidden" name="program" value={p.code} />
        <section className="widget">
          <table>
            <thead><tr><th>Code</th><th>Milestone</th><th>Stream</th><th>Due</th><th>Weight %</th>{money && <th>Value</th>}<th>Tasks</th><th title="Type the % done by hand when the tasks don't show it. Clear it to go back to the task roll-up.">Manual %</th><th>Progress</th><th>Actual</th><th>Expected</th><th>Health</th></tr></thead>
            <tbody>
              {ms.map((m, i) => {
                const r = milestoneProgress(m, asOf, mode, p.start);
                const overdue = m.due && m.due < asOf && r.actual < 1;
                return (
                  <tr key={m.id}>
                    <td className="nowrap"><Link href={href(m.id)}>{m.code}</Link></td>
                    <td><Link href={href(m.id)}>{m.name}</Link>{m.ref && <div className="small muted">{m.ref}</div>}</td>
                    <td className="small">{m.stream?.name ?? "Program"}</td>
                    <td className="nowrap">{edit ? <input name={`due:${m.id}`} defaultValue={m.due ? formatDate(m.due) : ""} placeholder="DDMM" size={11} className="search-inline" /> : formatDate(m.due) || "–"}{overdue && <div className="small err">overdue</div>}</td>
                    <td>{edit ? <input name={`w:${m.id}`} defaultValue={m.weightPct ?? ""} placeholder={eff[i].toFixed(1)} size={5} className="search-inline" /> : `${eff[i].toFixed(1)}%`}</td>
                    {money && <td className="nowrap">{m.value != null ? `${p.currency} ${Number(m.value).toLocaleString("en-IN")}` : "–"}</td>}
                    <td>{r.count ? <Link href={href(m.id)}>{r.done}/{r.count}</Link> : "0"}</td>
                    <td>{edit ? <input name={`p:${m.id}`} defaultValue={m.manualPct != null ? Math.round(m.manualPct * 1000) / 10 : ""} placeholder={r.count ? "tasks" : "–"} size={5} className="search-inline" aria-label={`${m.code} manual % done`} /> : m.manualPct != null ? pct(m.manualPct) : "–"}</td>
                    <td><Bar actual={r.actual} expected={r.expected} /></td>
                    <td>{r.source ? pct(r.actual) : "–"}{r.source === "MANUAL" && <div className="small muted">typed</div>}{r.source === "TASKS" && m.manualPct != null && <div className="small muted">tasks win</div>}</td><td>{r.source ? pct(r.expected) : "–"}</td>
                    <td><Rag r={milestoneRag(r, p.ragGreen, p.ragAmber)} /></td>
                  </tr>
                );
              })}
              {!ms.length && <tr><td colSpan={12} className="muted">No milestones yet. Import the plan to create them.</td></tr>}
            </tbody>
          </table>
        </section>
        {edit && ms.length > 0 && <SubmitButton>Save Milestones</SubmitButton>}
      </form>
    </>
  );
}
