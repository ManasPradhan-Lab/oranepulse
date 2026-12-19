import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import {
  ATT, band, CONTRACTOR_TYPE, canChangeAttendance, canEditResource, canSeeAttendance, canSeePay, canSeePerformance, canStaff, freeFor, monthDays, monthlyCost,
  STAFF_STATUS, totals, cellCode, noEmailCls, NO_EMAIL_TITLE, canSetGeneralManagement, GM_LABEL, GM_LEVEL, gmLevelOf, type GmLevel, mainProgram, isAttCode, TS_LABEL, utcDate, type StaffStatus, type TsStatus,
} from "@/lib/people";
import { asPerson, loadViewer, settingsFor, todayIso } from "@/server/people/context";
import { performanceOf } from "@/server/people/performance";
import { teamRollup } from "@/server/people/rollup";
import { TeamRollup } from "@/components/people/TeamRollup";
import { releaseFromProgram, saveResourceDetails, setAllocation, setGeneralManagement, setManager, setStaffStatus } from "@/server/people/actions";
import { DateInput } from "@/components/DateInput";
import { canHandOver, handoverRights } from "@/lib/handover";
import { LeavingStatusForm } from "@/components/handover/LeavingStatusForm";
import { photoUrl } from "@/lib/photo";
import { TypeCompanyFields } from "@/components/people/TypeCompanyFields";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions, getOptionsMap } from "@/server/masters/options";
import { DeleteResource } from "@/components/people/DeleteResource";
import { AddAllocationForm } from "@/components/people/AddAllocationForm";

const pctTxt = (x: number | null) => (x == null ? "No Data" : `${Math.round(x * 100)}%`);
const initials = (n: string) => n.split(" ").filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const money = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const SEGS = ["var(--link)", "var(--g)", "var(--a)", "var(--brand)", "var(--n)"];
const TABS = ["profile", "allocation", "staffing", "attendance", "timesheets", "performance"] as const;
type Tab = (typeof TABS)[number];
const Empty = ({ v }: { v: unknown }) => (v == null || v === "" ? <span className="muted">Not set</span> : <>{v as string}</>);

type SP = { e?: string; ok?: string; tab?: string; edit?: string };

export default async function ResourcePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const v = await loadViewer(user);
  const r = await db.resource.findUnique({
    where: { id: decodeURIComponent(id) },
    include: {
      allocations: { include: { program: true, module: true }, orderBy: { pct: "desc" } }, manager: true, user: true,
      staffLog: { orderBy: { at: "desc" }, take: 30 }, leaveReqs: { orderBy: { from: "desc" }, take: 12 },
      timesheets: { orderBy: { weekStart: "desc" }, take: 12, include: { program: true, lines: true } },
    },
  });
  if (!r) notFound();
  const person = asPerson(r);
  if (!canSeeAttendance(v, person) && !canSeePerformance(v, person)) notFound();

  const perf = canSeePerformance(v, person) ? await performanceOf(r.id, r.userId, r.attendanceApplicable) : null;
  const tab: Tab = TABS.includes(sp.tab as Tab) && (sp.tab !== "performance" || perf) ? (sp.tab as Tab) : "profile";
  const href = (t: Tab) => `/resources/${encodeURIComponent(r.id)}?tab=${t}`;
  const rollup = tab === "performance" ? await teamRollup(r.userId) : null;
  // Each person's own score in a team list: the person themselves, org-wide roles, or a manager of that program.
  const showMembers = (programId: string | null) =>
    v.resourceId === r.id || ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR"].includes(v.orgRole) ||
    (!!programId && v.memberships.some((m) => m.programId === programId && ["PROGRAM_MGR", "DELIVERY_MGR", "PORTFOLIO_MGR"].includes(m.role)));

  const seePay = canSeePay(user.orgRole);
  const mayEdit = canEditResource(v, person);
  const editing = mayEdit && sp.edit === "1";
  const projectRoles = tab === "allocation" ? await getOptions("projectRole") : [];
  const opts = editing ? await getOptionsMap(["resourceType", "designation", "location", "contractorCompany"]) : { resourceType: [], designation: [], location: [], contractorCompany: [] };
  const staffRoles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  const mayStaff = staffRoles.some(canStaff);
  const myStaffProgs = !mayStaff ? [] : ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole)
    ? await db.program.findMany({ include: { streams: { include: { modules: { orderBy: { code: "asc" } } } } }, orderBy: { number: "asc" } })
    : await db.program.findMany({
      where: { id: { in: user.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR").map((m) => m.programId) } },
      include: { streams: { include: { modules: { orderBy: { code: "asc" } } } } }, orderBy: { number: "asc" },
    });
  const modsOf = (programId: string) => myStaffProgs.find((p) => p.id === programId)?.streams.flatMap((s) => s.modules) ?? [];
  const st = STAFF_STATUS[r.status as StaffStatus] ?? STAFF_STATUS.ACTIVE;
  const total = r.allocations.reduce((a, x) => a + x.pct, 0);
  const free = Math.max(0, 100 - total);
  const managers = ["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole)
    ? await db.user.findMany({ where: { active: true, NOT: { orgRole: { in: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE", "CONTRACTOR"] } } }, orderBy: { name: "asc" }, select: { id: true, name: true } })
    : [];
  const cost = seePay && r.compAmount != null ? monthlyCost(r.compType, Number(r.compAmount)) : null;
  const gm = gmLevelOf(r); // General Management level: ORG (no allocation) or PROJECT (allocated, no module)
  const sub = [r.designation, r.resourceType, r.location].filter(Boolean).join(" · ");

  return (
    <>
      <div className="crumbs"><Link href="/resources">Resources</Link> › {r.name}</div>

      <section className="widget rp-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {r.user?.photoKey ? <img src={photoUrl(r.user)!} alt="" className="avatar rp-avatar" /> : <span className="avatar rp-avatar">{initials(r.name)}</span>}
        <div className="rp-who">
          <h1><span className={noEmailCls(r.email ?? r.user?.email)} title={r.email ?? r.user?.email ? undefined : NO_EMAIL_TITLE}>{r.name}</span> <span className={`loz ${st.loz}`}>{st.label}</span>{gm && <> <span className="loz prog" title={`${GM_LEVEL[gm].label}: ${GM_LEVEL[gm].help}`}>{GM_LABEL} · {GM_LEVEL[gm].short}</span></>}</h1>
          <div className="muted">{sub || "No designation yet"}</div>
          <div className="rp-chips small">
            <span><b>Employee ID</b> {r.employeeId ?? <span className="muted">Not set</span>}</span>
            <span><b>Email</b> {r.email ?? r.user?.email ?? <span className="no-email" title={NO_EMAIL_TITLE}>Not set</span>}</span>
            {r.phone && <span><b>Phone</b> {r.phone}</span>}
            <span><b>People Manager</b> {r.manager?.name ?? <span className="muted">Not set</span>}</span>
            {r.weeklyHours != null && <span><b>Weekly Hours</b> {r.weeklyHours}</span>}
          </div>
        </div>
        <Link href={href("allocation")} className="rp-alloc" title="Open the Allocation tab">
          <span className="small muted">{gm === "ORG" ? GM_LABEL : "Allocated"}</span>
          <b className={total > 100 ? "rp-over" : ""}>{gm === "ORG" ? "Overhead" : `${total}%`}</b>
          <Meter allocs={r.allocations.map((a) => ({ code: a.program.code, pct: a.pct }))} />
          <span className="small muted">{gm === "ORG" ? `${GM_LABEL} · all programs` : r.allocations.length ? `${r.allocations.length} program${r.allocations.length > 1 ? "s" : ""} · ${free}% free` : "Not allocated"}</span>
        </Link>
      </section>

      <nav className="tabs">
        <Link href={href("profile")} className={tab === "profile" ? "on" : ""}>Profile</Link>
        <Link href={href("allocation")} className={tab === "allocation" ? "on" : ""}>Allocation <span className="rp-count">{r.allocations.length}</span></Link>
        <Link href={href("staffing")} className={tab === "staffing" ? "on" : ""}>Staffing</Link>
        <Link href={href("attendance")} className={tab === "attendance" ? "on" : ""}>Attendance and Leave</Link>
        <Link href={href("timesheets")} className={tab === "timesheets" ? "on" : ""}>Timesheets</Link>
        {perf && <Link href={href("performance")} className={tab === "performance" ? "on" : ""}>Performance</Link>}
      </nav>
      {sp.e && <p className="err rp-msg">{sp.e}</p>}
      {sp.ok && <p className="ok rp-msg">{sp.ok}</p>}

      {tab === "profile" && !editing && (
        <>
          <div className="rp-cards">
            <section className="widget">
              <header>Identity <span className="wright">
                {r.userId && (r.userId === user.id || user.orgRole === "ADMIN") && <Link className="btn sm" href={r.userId === user.id ? "/profile" : `/profile?u=${encodeURIComponent(r.userId)}`}>Photo and Status</Link>}
                {mayEdit && <Link className="btn sm primary" href={`${href("profile")}&edit=1`}>Edit Details</Link>}
                {user.orgRole === "ADMIN" && r.userId !== user.id && <DeleteResource resourceId={r.id} name={r.name} />}
              </span></header>
              <dl className="kv">
                <dt>Name</dt><dd>{r.name}</dd>
                <dt>Employee ID</dt><dd><Empty v={r.employeeId} /></dd>
                <dt>Email</dt><dd><Empty v={r.email} /></dd>
                <dt>Phone</dt><dd><Empty v={r.phone} /></dd>
                <dt>Pulse Login</dt><dd>{r.user ? r.user.email : <span className="muted">No login linked</span>}</dd>
                <dt>Resource ID</dt><dd className="muted">{r.id}</dd>
              </dl>
            </section>
            <section className="widget">
              <header>Work</header>
              <dl className="kv">
                <dt>Type</dt><dd><Empty v={r.resourceType} /></dd>
                {r.resourceType === CONTRACTOR_TYPE && <><dt>Contractor Company</dt><dd><Empty v={r.contractorCompany} /></dd></>}
                <dt>Designation</dt><dd><Empty v={r.designation} /></dd>
                <dt>Location</dt><dd><Empty v={r.location} /></dd>
                <dt>Joined On</dt><dd>{r.joinedOn ? formatDate(r.joinedOn) : <span className="muted">Not set</span>}</dd>
                <dt>Weekly Hours</dt><dd>{r.weeklyHours != null ? `${r.weeklyHours} h` : <span className="muted">Not set</span>}</dd>
                <dt>Attendance</dt><dd>{r.attendanceApplicable ? "Applicable" : <span className="loz">Not Applicable</span>}</dd>
              </dl>
            </section>
            {seePay && (
              <section className="widget">
                <header>Pay <span className="wright small muted">CEO, CFO, Admin, Portfolio, Program Manager, HR Head</span></header>
                <dl className="kv">
                  <dt>Pay Basis</dt><dd>{r.compType === "HOURLY" ? "Hourly" : r.compType === "MONTHLY" ? "Monthly" : <span className="muted">Not set</span>}</dd>
                  <dt>Salary</dt><dd>{r.compAmount != null ? `${money(Number(r.compAmount))} ${r.compType === "HOURLY" ? "an hour" : "a month"}` : <span className="muted">Not set</span>}</dd>
                  <dt>Monthly Cost</dt><dd>{cost != null ? money(Math.round(cost)) : <span className="muted">–</span>}</dd>
                </dl>
              </section>
            )}
          </div>
          {!mayEdit && <p className="muted small">View only. Admin, HR, the Portfolio Manager or this person&apos;s Program Manager can change these details.</p>}
        </>
      )}

      {tab === "profile" && editing && (
        <form action={saveResourceDetails} className="widget rp-form">
          <input type="hidden" name="resourceId" value={r.id} />
          <h3>Identity</h3>
          <div className="grid2">
            <label>Name * <input name="name" defaultValue={r.name} required maxLength={120} /></label>
            <label>Employee ID <input name="employeeId" defaultValue={r.employeeId ?? ""} maxLength={40} placeholder="e.g. ORN-1042" /></label>
            <label>Email <input name="email" type="email" defaultValue={r.email ?? ""} placeholder="name@orane.in" /></label>
            <label>Phone <input name="phone" type="tel" defaultValue={r.phone ?? ""} maxLength={30} placeholder="+91 98xxx xxxxx" /></label>
          </div>
          <h3>Work</h3>
          <div className="grid2">
            <TypeCompanyFields types={opts.resourceType} companies={opts.contractorCompany} type={r.resourceType} company={r.contractorCompany} contractor={CONTRACTOR_TYPE} />
            <label>Designation <MasterSelect name="designation" options={opts.designation} current={r.designation} blank="Not set" /></label>
            <label>Location <MasterSelect name="location" options={opts.location} current={r.location} blank="Not set" /></label>
            <div className="fld"><DateInput name="joinedOn" label="Joined On" defaultValue={r.joinedOn} /></div>
            <label>Weekly Hours <input name="weeklyHours" type="number" min={0} max={80} step={0.5} defaultValue={r.weeklyHours ?? ""} placeholder="40" /></label>
            <label>Attendance Applicable
              <select name="attendanceApplicable" defaultValue={r.attendanceApplicable ? "yes" : "no"}><option value="yes">Yes, track in the Attendance Register</option><option value="no">No, leave out of attendance</option></select>
            </label>
          </div>
          {seePay && (
            <>
              <h3>Pay</h3>
              <div className="grid2">
                <label>Pay Basis
                  <select name="compType" defaultValue={r.compType ?? ""}><option value="">Not set</option><option value="MONTHLY">Monthly Salary</option><option value="HOURLY">Hourly Rate</option></select>
                </label>
                <label>Salary or Rate <input name="compAmount" type="number" min={0} step="0.01" defaultValue={r.compAmount != null ? Number(r.compAmount) : ""} /></label>
              </div>
            </>
          )}
          <div className="form-row rp-actions">
            <button className="btn primary">Save Details</button>
            <Link className="btn" href={href("profile")}>Cancel</Link>
            <span className="muted small">Every change is logged. The Resource ID never changes.</span>
          </div>
        </form>
      )}

      {tab === "allocation" && (
        <section className="widget">
          <header>Allocation <span className="wright small muted">{gm === "ORG" ? `${GM_LEVEL.ORG.label} · company overhead` : `${gm ? `${GM_LEVEL[gm].label} · ` : ""}${total}% of 100% used · ${free}% free`}</span></header>
          {gm && <GeneralManagement r={r} level={gm} canSet={canSetGeneralManagement(user.orgRole)} />}
          {gm !== "ORG" && <>
          <Meter allocs={r.allocations.map((a) => ({ code: a.program.code, pct: a.pct }))} big />
          <table>
            <thead><tr><th>Program</th><th title="The role this person plays on that program. Designation (HR title) is on Profile.">Project Role</th>{!gm && <th>Module</th>}<th style={{ width: 120 }}>Allocation</th><th style={{ width: 90 }} /></tr></thead>
            <tbody>
              {r.allocations.map((a, i) => {
                const can = myStaffProgs.some((p) => p.id === a.programId);
                const fid = `al-${i}`;
                return (
                  <tr key={a.programId}>
                    <td><i className="rp-dot" style={{ background: SEGS[i % SEGS.length] }} /> <Link href={`/programs/${a.program.code}`}>{a.program.number} · {a.program.code}</Link> <span className="muted small">{a.program.name}</span></td>
                    <td>{can
                      ? <MasterSelect name="projectRole" form={fid} className="rp-mod" options={projectRoles} current={a.projectRole} blank="Not set" aria-label="Project Role" />
                      : (a.projectRole ?? <span className="muted">–</span>)}</td>
                    {!gm && <td>
                      {can ? (
                        <select name="moduleId" form={fid} className="rp-mod" defaultValue={a.moduleId ?? ""} aria-label="Module">
                          <option value="">No Module</option>
                          {modsOf(a.programId).map((m) => <option key={m.id} value={m.id}>{m.code}{m.name ? ` · ${m.name}` : ""}</option>)}
                        </select>
                      ) : (a.module?.code ?? <span className="muted">–</span>)}
                    </td>}
                    <td className="rp-pctcell">{can ? <><input name="pct" form={fid} type="number" min={0} max={freeFor(r.allocations, a.programId)} step={5} defaultValue={a.pct} className="rp-pct" aria-label="Allocation %" /> %</> : `${a.pct}%`}</td>
                    <td>{can && <form id={fid} action={setAllocation}><input type="hidden" name="resourceId" value={r.id} /><input type="hidden" name="programId" value={a.programId} /><button className="btn sm">Save</button></form>}</td>
                  </tr>
                );
              })}
              {!r.allocations.length && <tr><td colSpan={5} className="muted">Not allocated{r.status === "BENCH" && r.benchFrom ? `, on the bench since ${formatDate(r.benchFrom)}` : ""}.</td></tr>}
            </tbody>
          </table>

          {myStaffProgs.some((p) => !p.closedAt && !r.allocations.some((a) => a.programId === p.id)) && (
            <>
              <h3>Add to a Program</h3>
              {free > 0 ? (
                <AddAllocationForm action={setAllocation} resourceId={r.id} free={free} projectRoles={projectRoles} hideModule={!!gm}
                  programs={myStaffProgs.filter((p) => !p.closedAt && !r.allocations.some((a) => a.programId === p.id)).map((p) => ({
                    id: p.id, label: `${p.number} · ${p.code}`,
                    modules: p.streams.flatMap((s) => s.modules).map((m) => ({ id: m.id, label: m.name ? `${m.code} · ${m.name}` : m.code })),
                  }))} />
              ) : <p className="muted small">Fully allocated. Lower another program first to free some time.</p>}
            </>
          )}
          <p className="muted small">Project Role is what the person does on that program (from Admin › Masters › Project Roles); it does not change what they can do in Pulse. The total can never go over 100% across programs; Pulse refuses the change and says how much is free. Changes are logged.</p>
          </>}

          {gm !== "ORG" && mayStaff && r.allocations.some((a) => myStaffProgs.some((p) => p.id === a.programId)) && (
            <details className="rp-details">
              <summary><b>Release From a Program</b> <span className="muted small">goes to the bench when no allocation is left</span></summary>
              <form action={releaseFromProgram} className="stack">
                <input type="hidden" name="resourceId" value={r.id} />
                <label>Program <select name="programId">{r.allocations.filter((a) => myStaffProgs.some((p) => p.id === a.programId)).map((a) => <option key={a.programId} value={a.programId}>{a.program.code} ({a.pct}%)</option>)}</select></label>
                <label>Reason <input name="reason" placeholder="e.g. Module went live" /></label>
                <label><input type="checkbox" name="replace" /> Raise a Replacement request</label>
                <div><button className="btn danger">Release</button></div>
              </form>
            </details>
          )}
          {!gm && <GeneralManagement r={r} level={null} canSet={canSetGeneralManagement(user.orgRole)} />}
        </section>
      )}

      {tab === "staffing" && <Staffing r={r} managers={managers} mayStaff={mayStaff} canAtt={canChangeAttendance(v, person)} canHand={canHandOver(handoverRights(user))} />}
      {tab === "attendance" && <AttendanceTab r={r} />}

      {tab === "timesheets" && (
        <section className="widget">
          <header>Timesheets <span className="wright small"><Link href="/timesheets">All Timesheets</Link></span></header>
          {r.generalManagement && <p className="muted small">{GM_LABEL} ({gm ? GM_LEVEL[gm].label : ""}): no timesheet needed. Their salary is overhead{gm === "PROJECT" ? " of the programs they are allocated to" : " for all programs"}.</p>}
          <table>
            <thead><tr><th>Ref</th><th>Program</th><th>Week</th><th>Hours</th><th>Status</th></tr></thead>
            <tbody>
              {r.timesheets.map((s) => <tr key={s.id}><td><Link href={`/timesheets/${s.id}`}>{s.ref}</Link></td><td>{s.program.code}</td><td>Week of {formatDate(s.weekStart)}</td><td>{s.lines.reduce((a, l) => a + l.hours.reduce((x, y) => x + y, 0), 0)} h</td><td><span className="loz">{TS_LABEL[s.status as TsStatus]}</span></td></tr>)}
              {!r.timesheets.length && <tr><td colSpan={5} className="muted">No timesheets yet.</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {tab === "performance" && perf && (
        <section className="widget">
          <header>Performance <span className="wright muted small">last 13 weeks from {formatDate(perf.from)} · visible to the person, their managers, CEO, CFO and Admin</span></header>
          <div className="tiles">
            <div className="tile"><label>Discipline</label><b>{perf.discipline ?? "–"}</b><span>{perf.discipline != null ? band(perf.discipline).label : "Not enough data"}</span></div>
            <div className="tile"><label>Productivity</label><b>{perf.productivity ?? "–"}</b><span>{perf.productivity != null ? band(perf.productivity).label : "Not enough data"}</span></div>
          </div>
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
      {tab === "performance" && perf && rollup && <TeamRollup data={rollup} showMembers={showMembers} />}
    </>
  );
}

/** Stacked bar of a person's allocation by program, grey for what is free. */
function Meter({ allocs, big }: { allocs: { code: string; pct: number }[]; big?: boolean }) {
  const used = allocs.reduce((a, x) => a + x.pct, 0);
  return (
    <div className={`stackbar rp-meter${big ? " big" : ""}`} role="img" aria-label={`${used}% allocated`}>
      {allocs.map((a, i) => <i key={a.code} title={`${a.code} ${a.pct}%`} style={{ width: `${Math.min(100, a.pct)}%`, background: SEGS[i % SEGS.length] }} />)}
    </div>
  );
}

type Res = Prisma.ResourceGetPayload<{
  include: { allocations: { include: { program: true; module: true } }; manager: true; user: true; staffLog: true; leaveReqs: true; timesheets: { include: { program: true; lines: true } } };
}>;

async function Staffing({ r, managers, mayStaff, canAtt, canHand }: { r: Res; managers: { id: string; name: string }[]; mayStaff: boolean; canAtt: boolean; canHand: boolean }) {
  const names = new Map((await db.user.findMany({ where: { id: { in: r.staffLog.map((l) => l.byId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const st = STAFF_STATUS[r.status as StaffStatus] ?? STAFF_STATUS.ACTIVE;
  return (
    <div className="cols">
      <section className="widget">
        <header>Status and Manager</header>
        <dl className="kv">
          <dt>Status</dt><dd><span className={`loz ${st.loz}`}>{st.label}</span>{r.status === "BENCH" && r.benchFrom && <span className="muted small"> since {formatDate(r.benchFrom)}</span>}</dd>
          <dt>People Manager</dt><dd>{r.manager?.name ?? <span className="muted">Not set</span>}</dd>
          {r.lastDay && <><dt>Last Working Day</dt><dd>{formatDate(r.lastDay)}</dd></>}
          {r.leaveFrom && <><dt>Long Leave</dt><dd>{formatDate(r.leaveFrom)} to {formatDate(r.leaveTo)}</dd></>}
          {r.statusNote && <><dt>Note</dt><dd>{r.statusNote}</dd></>}
          <dt>Attendance</dt><dd>{canAtt ? "You can set this person's WFH, leave and attendance." : "View only."}</dd>
        </dl>
        {managers.length > 0 && (
          <form action={setManager} className="form-row rp-actions">
            <input type="hidden" name="resourceId" value={r.id} />
            <select name="managerId" defaultValue={r.managerId ?? ""} aria-label="People Manager"><option value="">No People Manager</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            <button className="btn">Set People Manager</button>
          </form>
        )}
        {mayStaff && (
          <details className="rp-details">
            <summary><b>Change Status</b> <span className="muted small">notice period, resigned, long leave</span></summary>
            <LeavingStatusForm action={setStaffStatus} resourceId={r.id} current={r.status} className="stack">
              <input type="hidden" name="resourceId" value={r.id} />
              <label>Status <select name="status" defaultValue={r.status}>{Object.entries(STAFF_STATUS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select></label>
              <DateInput name="lastDay" label="Last Working Day" defaultValue={r.lastDay} />
              <DateInput name="leaveFrom" label="Long Leave From" defaultValue={r.leaveFrom} />
              <DateInput name="leaveTo" label="Long Leave To" defaultValue={r.leaveTo} />
              <label>Note <input name="note" defaultValue={r.statusNote ?? ""} /></label>
              <label><input type="checkbox" name="request" defaultChecked /> Raise a Replacement or Backfill request for HR</label>
              <p className="muted small">Resigned or Exited asks who the replacement is: their open tasks and roles move to that person; completed tasks keep their name.</p>
              <div><button className="btn primary">Save Status</button></div>
            </LeavingStatusForm>
          </details>
        )}
        {canHand && <p className="rp-actions"><Link className="btn" href={`/handover?from=${encodeURIComponent(r.id)}`}>Hand Over Responsibilities</Link> <span className="muted small">move {r.name.split(" ")[0]}&apos;s open tasks, module leads and actions to someone else, with a preview first</span></p>}
      </section>
      <section className="widget">
        <header>History</header>
        <ul className="rp-log">
          {r.staffLog.map((l) => <li key={l.id}><span className="small muted">{formatDate(l.at)}</span> {l.what}{l.byId && <span className="small muted"> · {names.get(l.byId) ?? ""}</span>}</li>)}
          {!r.staffLog.length && <li className="muted">No changes yet.</li>}
        </ul>
      </section>
    </div>
  );
}

async function AttendanceTab({ r }: { r: Res }) {
  const today = todayIso();
  const month = monthDays(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const range = { gte: utcDate(month[0]), lte: utcDate(month[month.length - 1]) };
  const marks = await db.attendance.findMany({ where: { resourceId: r.id, date: range } });
  const hol = new Set((await db.holiday.findMany({ where: { date: range } })).map((h) => h.date.toISOString().slice(0, 10)));
  const mk = new Map(marks.map((m) => [m.date.toISOString().slice(0, 10), m.code]));
  const main = mainProgram(r.allocations);
  const unmarkedAbsent = main ? (await settingsFor([main])).get(main)!.unmarkedAbsent : true;
  const t = totals(month.map((d) => { const c = mk.get(d); return cellCode({ marked: c && isAttCode(c) ? c : null, holiday: hol.has(d), date: d, today, unmarkedAbsent }); }));
  return (
    <>
      {!r.attendanceApplicable && <p className="muted rp-msg">Attendance is not applicable for this person, so they are left out of the Attendance Register, Who&apos;s Out and Team Today counts. Change it under Profile › Edit Details.</p>}
      {r.attendanceApplicable && <div className="tiles">
        <Link className="tile" href={`/attendance?q=${encodeURIComponent(r.name)}`}><label>Present This Month</label><b>{t.WFO + t.WFH + t.CS}</b><span>WFO {t.WFO} · WFH {t.WFH} · Client Site {t.CS}</span></Link>
        <div className="tile"><label>Leave</label><b>{t.leaveDays}</b><span>days this month</span></div>
        <div className="tile"><label>Absent</label><b>{t.absent}</b><span>days this month</span></div>
      </div>}
      <section className="widget">
        <header>Leave and WFH Requests <span className="wright small"><Link href={`/attendance?q=${encodeURIComponent(r.name)}`}>Open in the Register</Link></span></header>
        <table>
          <thead><tr><th>Type</th><th>Dates</th><th>Status</th></tr></thead>
          <tbody>
            {r.leaveReqs.map((l) => <tr key={l.id}><td>{l.type === "WFH" ? "WFH" : `${(l.leaveType ?? "").replace("_", " ").toLowerCase()} leave`}</td><td>{formatDate(l.from)} to {formatDate(l.to)}</td><td><span className="loz">{l.status}</span></td></tr>)}
            {!r.leaveReqs.length && <tr><td colSpan={3} className="muted">None.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

/**
 * General Management (Manas, 19 Dec): two options. Organization-Level Overhead = all programs, salary is company overhead,
 * no program allocation. Project-Level Overhead = allocated to programs without a module, salary x allocation is that
 * program's overhead. Either: no timesheet, no Module on allocations. Admin, Portfolio Manager, Head of HR switch it.
 */
function GeneralManagement({ r, level, canSet }: { r: { id: string; name: string; allocations: { programId: string; pct: number; program: { code: string } }[] }; level: GmLevel | null; canSet: boolean }) {
  if (!level && !canSet) return null;
  const allocTxt = r.allocations.map((a) => `${a.program.code} ${a.pct}%`).join(", ");
  const options = (
    <>
      {(["ORG", "PROJECT"] as GmLevel[]).filter((l) => l !== level).map((l) => (
        <label key={l} className="rp-gmopt"><input type="radio" name="level" value={l} defaultChecked={level ? true : l === "ORG"} required /> <b>{GM_LEVEL[l].label}</b> <span className="muted small">{GM_LEVEL[l].help}</span></label>
      ))}
      {level !== "ORG" && r.allocations.length > 0 && <label className="small"><input type="checkbox" name="confirm" /> For Organization-Level: remove their program allocations ({allocTxt}). Program access and roles stay.</label>}
    </>
  );
  if (level) return (
    <div className="rp-gm">
      {level === "ORG"
        ? <p><b>{GM_LABEL}, {GM_LEVEL.ORG.label}.</b> {r.name} serves all programs across Pulse. Their salary is company overhead (each program&apos;s Company Overhead in Program Settings), not charged to one program. No program allocation, no timesheet, never on the bench.</p>
        : <p><b>{GM_LABEL}, {GM_LEVEL.PROJECT.label}.</b> {r.name} is allocated to programs below without a module. Each program carries their salary times their allocation as overhead (P&amp;L line &quot;Project-level overhead staff&quot;). No timesheet, never on the bench.</p>}
      {canSet && (
        <div className="rp-gmrow">
          <form action={setGeneralManagement} className="form-row">
            <input type="hidden" name="resourceId" value={r.id} />
            {options}
            <button className="btn sm">Change</button>
          </form>
          <form action={setGeneralManagement}><input type="hidden" name="resourceId" value={r.id} /><input type="hidden" name="level" value="OFF" /><button className="btn sm">Switch Off General Management</button></form>
        </div>
      )}
    </div>
  );
  return (
    <details className="rp-details">
      <summary><b>Mark as {GM_LABEL}</b> <span className="muted small">overhead at organization or project level, no timesheet, no module</span></summary>
      <form action={setGeneralManagement} className="stack rp-gmform">
        <input type="hidden" name="resourceId" value={r.id} />
        {options}
        <div><button className="btn primary">Mark as {GM_LABEL}</button></div>
      </form>
    </details>
  );
}
