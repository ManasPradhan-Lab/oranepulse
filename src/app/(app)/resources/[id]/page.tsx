import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import {
  ATT, band, canChangeAttendance, canSeeAttendance, canSeePay, canSeePerformance, canStaff, monthDays, STAFF_STATUS, totals, cellCode, mainProgram,
  isAttCode, TS_LABEL, utcDate, type StaffStatus, type TsStatus,
} from "@/lib/people";
import { asPerson, loadViewer, settingsFor, todayIso } from "@/server/people/context";
import { performanceOf } from "@/server/people/performance";
import { releaseFromProgram, setAllocation, setManager, setStaffStatus } from "@/server/people/actions";
import { DateInput } from "@/components/DateInput";

const pctTxt = (x: number | null) => (x == null ? "No Data" : `${Math.round(x * 100)}%`);

export default async function ResourcePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const v = await loadViewer(user);
  const r = await db.resource.findUnique({
    where: { id: decodeURIComponent(id) },
    include: {
      allocations: { include: { program: true, module: true } }, manager: true, user: true,
      staffLog: { orderBy: { at: "desc" }, take: 20 }, leaveReqs: { orderBy: { from: "desc" }, take: 10 },
      timesheets: { orderBy: { weekStart: "desc" }, take: 8, include: { program: true, lines: true } },
    },
  });
  if (!r) notFound();
  const person = asPerson(r);
  if (!canSeeAttendance(v, person) && !canSeePerformance(v, person)) notFound();
  const today = todayIso();
  const month = monthDays(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const marks = await db.attendance.findMany({ where: { resourceId: r.id, date: { gte: utcDate(month[0]), lte: utcDate(month[month.length - 1]) } } });
  const hol = new Set((await db.holiday.findMany({ where: { date: { gte: utcDate(month[0]), lte: utcDate(month[month.length - 1]) } } })).map((h) => h.date.toISOString().slice(0, 10)));
  const mk = new Map(marks.map((m) => [m.date.toISOString().slice(0, 10), m.code]));
  const main = mainProgram(r.allocations);
  const unmarkedAbsent = main ? (await settingsFor([main])).get(main)!.unmarkedAbsent : true;
  const t = totals(month.map((d) => { const c = mk.get(d); return cellCode({ marked: c && isAttCode(c) ? c : null, holiday: hol.has(d), date: d, today, unmarkedAbsent }); }));
  const staffRoles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  const mayStaff = staffRoles.some(canStaff);
  const myStaffProgs = ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole)
    ? await db.program.findMany({ include: { streams: { include: { modules: true } } }, orderBy: { number: "asc" } })
    : await db.program.findMany({ where: { id: { in: user.memberships.filter((m) => m.role === "PROGRAM_MGR").map((m) => m.programId) } }, include: { streams: { include: { modules: true } } } });
  const perf = canSeePerformance(v, person) ? await performanceOf(r.id, r.userId) : null;
  const money = canSeePay(user.orgRole);
  const st = STAFF_STATUS[r.status as StaffStatus] ?? STAFF_STATUS.ACTIVE;
  const total = r.allocations.reduce((a, x) => a + x.pct, 0);
  const managers = ["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole)
    ? await db.user.findMany({ where: { active: true, NOT: { orgRole: { in: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE", "CONTRACTOR"] } } }, orderBy: { name: "asc" }, select: { id: true, name: true } })
    : [];
  const logNames = new Map((await db.user.findMany({ where: { id: { in: r.staffLog.map((l) => l.byId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  return (
    <>
      <div className="crumbs"><Link href="/resources">Resources</Link> › {r.name}</div>
      <h1>{r.name} <span className={`loz ${st.loz}`}>{st.label}</span></h1>
      <p className="muted">{[r.designation, r.resourceType, r.location].filter(Boolean).join(" · ")}{r.user && <> · {r.user.email}</>}</p>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      <div className="tiles">
        <div className="tile"><label>Allocated</label><b>{total}%</b><span>{r.allocations.length} program(s)</span></div>
        <Link className="tile" href={`/attendance?q=${encodeURIComponent(r.name)}`}><label>This Month</label><b>{t.WFO + t.WFH + t.CS}</b><span>WFO {t.WFO} · WFH {t.WFH} · CS {t.CS} · Leave {t.leaveDays} · Absent {t.absent}</span></Link>
        {perf && <div className="tile"><label>Discipline</label><b>{perf.discipline ?? "–"}</b><span>{perf.discipline != null ? band(perf.discipline).label : "Not enough data"}</span></div>}
        {perf && <div className="tile"><label>Productivity</label><b>{perf.productivity ?? "–"}</b><span>{perf.productivity != null ? band(perf.productivity).label : "Not enough data"}</span></div>}
      </div>

      <div className="cols">
        <section className="widget">
          <header>Allocation</header>
          <table>
            <thead><tr><th>Program</th><th>Module</th><th>%</th></tr></thead>
            <tbody>
              {r.allocations.map((a) => <tr key={a.programId}><td><Link href={`/programs/${a.program.code}`}>{a.program.number} · {a.program.code}</Link></td><td>{a.module?.code}</td><td>{a.pct}%</td></tr>)}
              {!r.allocations.length && <tr><td colSpan={3} className="muted">Not allocated{r.status === "BENCH" && r.benchFrom ? `, on the bench since ${formatDate(r.benchFrom)}` : ""}.</td></tr>}
            </tbody>
          </table>
          {mayStaff && myStaffProgs.length > 0 && (
            <form action={setAllocation} className="form-row" style={{ marginTop: 10 }}>
              <input type="hidden" name="resourceId" value={r.id} />
              <select name="programId">{myStaffProgs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
              <select name="moduleId"><option value="">Module (Optional)</option>{myStaffProgs.flatMap((p) => p.streams.flatMap((s) => s.modules.map((m) => <option key={m.id} value={m.id}>{p.code} {m.code}</option>)))}</select>
              <input name="pct" type="number" min={0} max={100} step={5} defaultValue={100} style={{ width: 80 }} aria-label="Allocation %" />%
              <button className="btn primary">Allocate</button>
            </form>
          )}
          <p className="muted small">A person can never be allocated over 100% across programs.</p>
        </section>

        <section className="widget">
          <header>Staffing</header>
          <dl className="kv">
            <dt>People Manager</dt><dd>{r.manager?.name ?? <span className="muted">Not set</span>}</dd>
            {r.lastDay && <><dt>Last Working Day</dt><dd>{formatDate(r.lastDay)}</dd></>}
            {r.leaveFrom && <><dt>Long Leave</dt><dd>{formatDate(r.leaveFrom)} to {formatDate(r.leaveTo)}</dd></>}
            {r.statusNote && <><dt>Note</dt><dd>{r.statusNote}</dd></>}
            {r.joinedOn && <><dt>Joined</dt><dd>{formatDate(r.joinedOn)}</dd></>}
            {money && r.compAmount && <><dt>Compensation</dt><dd>{Number(r.compAmount).toLocaleString("en-IN")} {r.compType === "HOURLY" ? "an hour" : "a month"}</dd></>}
            <dt>Attendance</dt><dd>{canChangeAttendance(v, person) ? "You can set this person's WFH, leave and attendance." : "View only."}</dd>
          </dl>
          {managers.length > 0 && (
            <form action={setManager} className="form-row" style={{ marginTop: 8 }}>
              <input type="hidden" name="resourceId" value={r.id} />
              <select name="managerId" defaultValue={r.managerId ?? ""} aria-label="People Manager"><option value="">No People Manager</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
              <button className="btn">Set People Manager</button>
            </form>
          )}
          {mayStaff && (
            <>
              <details style={{ marginTop: 10 }}>
                <summary><b>Change Status</b> <span className="muted small">notice period, resigned, long leave</span></summary>
                <form action={setStaffStatus} className="stack" style={{ marginTop: 8 }}>
                  <input type="hidden" name="resourceId" value={r.id} />
                  <label>Status <select name="status" defaultValue={r.status}>{Object.entries(STAFF_STATUS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select></label>
                  <DateInput name="lastDay" label="Last Working Day" defaultValue={r.lastDay} />
                  <DateInput name="leaveFrom" label="Long Leave From" defaultValue={r.leaveFrom} />
                  <DateInput name="leaveTo" label="Long Leave To" defaultValue={r.leaveTo} />
                  <label>Note <input name="note" defaultValue={r.statusNote ?? ""} /></label>
                  <label><input type="checkbox" name="request" defaultChecked /> Raise a Replacement or Backfill request for HR</label>
                  <button className="btn primary">Save Status</button>
                </form>
              </details>
              {r.allocations.length > 0 && (
                <details style={{ marginTop: 6 }}>
                  <summary><b>Release From Program</b> <span className="muted small">goes to the bench when no allocation is left</span></summary>
                  <form action={releaseFromProgram} className="stack" style={{ marginTop: 8 }}>
                    <input type="hidden" name="resourceId" value={r.id} />
                    <label>Program <select name="programId">{r.allocations.map((a) => <option key={a.programId} value={a.programId}>{a.program.code} ({a.pct}%)</option>)}</select></label>
                    <label>Reason <input name="reason" placeholder="e.g. Module went live" /></label>
                    <label><input type="checkbox" name="replace" /> Raise a Replacement request</label>
                    <button className="btn primary">Release</button>
                  </form>
                </details>
              )}
            </>
          )}
          {r.staffLog.length > 0 && (
            <div style={{ marginTop: 10 }}>
              {r.staffLog.map((l) => <div key={l.id} className="small muted">{formatDate(l.at)} · {l.what}{l.byId ? ` · ${logNames.get(l.byId) ?? ""}` : ""}</div>)}
            </div>
          )}
        </section>
      </div>

      {perf && (
        <section className="widget">
          <header>Performance <span className="muted small">last 13 weeks from {formatDate(perf.from)} · visible to the person, their managers, CEO, CFO and Admin</span></header>
          <div className="cols">
            <table>
              <thead><tr><th>Measure</th><th>Value</th><th>Weight</th></tr></thead>
              <tbody>
                <tr className="group"><td colSpan={3}><b>Discipline {perf.discipline ?? "–"}</b> {perf.discipline != null && <span className={`loz ${band(perf.discipline).loz}`}>{band(perf.discipline).label}</span>}</td></tr>
                <tr><td>Attendance Marked by Self</td><td>{pctTxt(perf.parts.marked)}</td><td>25%</td></tr>
                <tr><td>Meetings Attended</td><td>No Data</td><td>25%</td></tr>
                <tr><td>Task Updates on Time</td><td>{pctTxt(perf.parts.onTime)}</td><td>25%</td></tr>
                <tr><td>Timesheet by Monday 12:00</td><td>{pctTxt(perf.parts.tsOnTime)}</td><td>15%</td></tr>
                <tr><td>Leave Applied 3+ Days Ahead</td><td>{pctTxt(perf.parts.leaveAhead)}</td><td>10%</td></tr>
                <tr className="group"><td colSpan={3}><b>Productivity {perf.productivity ?? "–"}</b> {perf.productivity != null && <span className={`loz ${band(perf.productivity).loz}`}>{band(perf.productivity).label}</span>}</td></tr>
                <tr><td>Tasks Finished on Time</td><td>{pctTxt(perf.parts.onTime)}</td><td>35%</td></tr>
                <tr><td>Effort Accuracy</td><td>{pctTxt(perf.parts.effortAccuracy)}</td><td>20%</td></tr>
                <tr><td>Throughput vs Committed</td><td>{pctTxt(perf.parts.throughput)}</td><td>25%</td></tr>
                <tr><td>Quality (Not Reopened, No UAT Defects)</td><td>No Data</td><td>20%</td></tr>
              </tbody>
            </table>
            <div>
              <p className="small"><b>Hours</b>: Office and Client Site {perf.hours.office} h · WFH {perf.hours.wfh} h</p>
              <div className="wkbars">
                {perf.hours.weeks.map((w) => (
                  <span key={w.week} title={`Week of ${formatDate(w.week)}: office ${w.office} h, WFH ${w.wfh} h (plan 30 h)`}>
                    <i style={{ height: Math.min(60, w.office), background: ATT.WFO.bg }} /><i style={{ height: Math.min(60, w.wfh), background: ATT.WFH.bg }} />
                  </span>
                ))}
                {!perf.hours.weeks.length && <span className="muted small">No timesheets yet.</span>}
              </div>
              <p className="small"><b>WFH by Weekday</b>: {["Mon", "Tue", "Wed", "Thu", "Fri"].map((d, i) => `${d} ${perf.wfhByDay[i]}`).join(" · ")}</p>
              <p className="small"><b>Leave by Type</b>: {Object.entries(perf.leaveByType).map(([k, n]) => `${k.replace("_", " ").toLowerCase()} ${n}`).join(" · ") || "None"}</p>
              <p className="muted small">Bands: 85+ Strong, 70 to 84 Steady, 55 to 69 Watch, under 55 Needs Attention. Parts with no data yet are left out and their weight spread over the rest. Approved leave never lowers a score.</p>
            </div>
          </div>
        </section>
      )}

      <div className="cols">
        <section className="widget">
          <header>Leave and WFH</header>
          <table>
            <tbody>
              {r.leaveReqs.map((l) => <tr key={l.id}><td>{l.type === "WFH" ? "WFH" : `${(l.leaveType ?? "").replace("_", " ").toLowerCase()} leave`}</td><td>{formatDate(l.from)} to {formatDate(l.to)}</td><td><span className="loz">{l.status}</span></td></tr>)}
              {!r.leaveReqs.length && <tr><td className="muted">None.</td></tr>}
            </tbody>
          </table>
        </section>
        <section className="widget">
          <header>Timesheets</header>
          <table>
            <tbody>
              {r.timesheets.map((s) => <tr key={s.id}><td><Link href={`/timesheets/${s.id}`}>{s.ref}</Link></td><td>{s.program.code}</td><td>Week of {formatDate(s.weekStart)}</td><td>{s.lines.reduce((a, l) => a + l.hours.reduce((x, y) => x + y, 0), 0)} h</td><td><span className="loz">{TS_LABEL[s.status as TsStatus]}</span></td></tr>)}
              {!r.timesheets.length && <tr><td className="muted">None.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
