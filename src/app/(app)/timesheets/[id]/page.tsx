import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { roleIn } from "@/lib/permissions";
import {
  addDaysIso, billableHours, canSeePay, canTsAction, isoDay, lineHours, sheetHours, TS_ACTIONS, TS_DAYS, TS_LABEL, tsActionLabel,
  tsWarnings, utcDate, type TsStatus,
} from "@/lib/people";
import { saveTimesheet, timesheetAction } from "@/server/timesheets/actions";
import { assignedTo } from "@/lib/assignees";
import { getOptions } from "@/server/masters/options";

export default async function TimesheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const s = await db.timesheet.findUnique({
    where: { id },
    include: { resource: true, program: true, lines: { include: { task: { include: { module: true } } }, orderBy: { sortOrder: "asc" } }, log: { orderBy: { at: "asc" } } },
  });
  if (!s) notFound();
  const own = s.resource.userId === user.id;
  const pr = roleIn(user, s.programId);
  const seeAll = ["ADMIN", "CEO", "CFO", "PORTFOLIO_MGR", "HR_HEAD", "HR_EXEC"].includes(user.orgRole);
  if (!own && !seeAll && !(pr && ["PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"].includes(pr))) notFound();
  const wk = isoDay(s.weekStart);
  const edit = own && ["DRAFT", "REJECTED"].includes(s.status);
  const leave = await db.attendance.findMany({ where: { resourceId: s.resourceId, date: { gte: s.weekStart, lte: utcDate(addDaysIso(wk, 5)) }, code: { in: ["L", "A"] } } });
  const leaveIdx = leave.map((a) => Math.round((a.date.getTime() - s.weekStart.getTime()) / 864e5));
  const warn = tsWarnings(s.lines, leaveIdx);
  const actions = TS_ACTIONS.filter((a) => a !== "SUBMIT" && canTsAction(a, s.status as TsStatus, { isOwner: own, programRole: pr, orgRole: user.orgRole }));
  const openTasks = edit ? await db.task.findMany({ where: { kind: "TASK", status: { not: "COMPLETE" }, module: { stream: { programId: s.programId } }, ...assignedTo(user.id) }, take: 50, orderBy: { plannedEnd: "asc" } }) : [];
  const dayTot = (i: number) => s.lines.reduce((a, l) => a + (l.hours[i] ?? 0), 0);
  const money = canSeePay(user.orgRole) || own;
  const rate = s.resource.compType === "HOURLY" && s.resource.compAmount ? Number(s.resource.compAmount) : null;
  return (
    <>
      <div className="crumbs"><Link href="/timesheets">Timesheets</Link> › {s.ref}</div>
      <h1>{s.ref} <span className="loz">{TS_LABEL[s.status as TsStatus]}</span></h1>
      <p className="muted"><Link href={`/resources/${encodeURIComponent(s.resourceId)}`}>{s.resource.name}</Link> · {s.program.number} · {s.program.code} · Week of {formatDate(wk)}{s.payBatch && ` · ${s.payBatch}`}</p>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      {warn.length > 0 && <p className="err small">{warn.join(" ")}</p>}
      <section className="widget">
        <form action={saveTimesheet}>
          <input type="hidden" name="id" value={s.id} />
          <table className="ts">
            <thead><tr><th>Task or Category</th>{TS_DAYS.map((d, i) => <th key={d} className={leaveIdx.includes(i) ? "we" : ""}>{d}<br /><small>{formatDate(addDaysIso(wk, i)).slice(0, 6)}</small></th>)}<th>Total</th><th>Note</th>{edit && <th />}</tr></thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.task ? <Link href={`/tasks/${l.task.id}`}>{l.task.ref} {l.task.title}</Link> : l.category}{l.task && <span className="muted small"> · {l.task.module.code}</span>}</td>
                  {TS_DAYS.map((d, i) => <td key={d}>{edit ? <input name={`h_${l.id}_${i}`} type="number" min={0} max={24} step={0.5} defaultValue={l.hours[i] || ""} aria-label={`${d} hours`} /> : l.hours[i] || ""}</td>)}
                  <td><b>{lineHours(l)}</b></td>
                  <td>{edit ? <input name={`n_${l.id}`} defaultValue={l.note ?? ""} /> : <span className="small">{l.note}</span>}</td>
                  {edit && <td><button className="btn" name="remove" value={l.id} aria-label="Remove line">×</button></td>}
                </tr>
              ))}
              <tr className="group"><td><b>Total</b> <span className="muted small">billable {billableHours(s.lines)} h{money && rate ? ` · ${Math.round(billableHours(s.lines) * rate).toLocaleString("en-IN")} at the hourly rate` : ""}</span></td>{TS_DAYS.map((d, i) => <td key={d}><b>{dayTot(i)}</b></td>)}<td><b>{sheetHours(s.lines)}</b></td><td colSpan={edit ? 2 : 1} /></tr>
            </tbody>
          </table>
          {edit && (
            <div className="form-row" style={{ marginTop: 10 }}>
              <select name="add" defaultValue=""><option value="">Add a Line…</option><optgroup label="My Open Tasks">{openTasks.map((t) => <option key={t.id} value={t.id}>{t.ref} {t.title.slice(0, 60)}</option>)}</optgroup><optgroup label="Categories">{(await getOptions("tsCategory")).map((c) => <option key={c}>{c}</option>)}</optgroup></select>
              <button className="btn">Save</button>
              <button className="btn primary" name="submit" value="1">Submit to Program Manager</button>
            </div>
          )}
        </form>
        {actions.length > 0 && (
          <form action={timesheetAction} className="form-row" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={s.id} />
            <input name="comment" placeholder="Comment (needed to return)" style={{ minWidth: 280 }} />
            {actions.map((a, i) => <button key={a} className={`btn${i === 0 ? " primary" : ""}`} name="action" value={a}>{tsActionLabel(a)}</button>)}
          </form>
        )}
      </section>
      <section className="widget">
        <header>History</header>
        {s.log.map((l) => <div key={l.id} className="small">{formatDate(l.at)} · <b>{l.action.replace("_", " ").toLowerCase()}</b> · {l.byName}{l.comment && <span className="muted"> “{l.comment}”</span>}</div>)}
      </section>
    </>
  );
}
