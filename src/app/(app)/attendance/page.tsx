import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { isCustomer } from "@/lib/permissions";
import { canChangeAttendance, canDecideLeave, canRecommendLeave, emailOf, utcDate } from "@/lib/people";
import { asPerson, loadViewer, scopedPeople, settingsFor, todayIso } from "@/server/people/context";
import { buildRegister, registerTable } from "@/server/people/register";
import { decideLeave, requestLeave, savePeopleSettings } from "@/server/people/actions";
import { AttendanceGrid, CopyButton, Legend } from "@/components/people/AttendanceGrid";
import { AutoSubmit } from "@/components/people/AutoSubmit";
import { WhosOutToday } from "@/components/people/WhosOut";
import { DateInput } from "@/components/DateInput";
import { redirect } from "next/navigation";

export const metadata = { title: "Attendance · Orane Pulse" };

type SP = { tab?: string; m?: string; p?: string; s?: string; mod?: string; q?: string; e?: string; ok?: string };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ago = (days: number) => new Date(Date.now() - days * 864e5);
const LT: Record<string, string> = { CASUAL: "Casual", SICK: "Sick", EARNED: "Earned", COMP_OFF: "Comp Off" };

export default async function AttendancePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (isCustomer(user.orgRole)) redirect("/");
  const setProgs = ["ADMIN", "PORTFOLIO_MGR"].includes(user.orgRole) ? null : user.memberships.filter((m) => m.role === "PROGRAM_MGR").map((m) => m.programId);
  const canSettings = setProgs === null || setProgs.length > 0;
  const tab = sp.tab === "requests" || sp.tab === "out" || (sp.tab === "settings" && canSettings) ? sp.tab : "register";
  const qs = (o: Partial<SP>) => "?" + new URLSearchParams(Object.entries({ ...sp, e: undefined, ok: undefined, ...o }).filter(([, v]) => v) as [string, string][]).toString();
  return (
    <>
      <div className="crumbs">People › Attendance</div>
      <h1>Attendance <span className="muted small">Attendance Register, Leave and WFH</span></h1>
      <nav className="tabs">
        <Link href={qs({ tab: "register" })} className={tab === "register" ? "on" : ""}>Register</Link>
        <Link href={qs({ tab: "requests" })} className={tab === "requests" ? "on" : ""}>Leave and WFH Requests</Link>
        <Link href={qs({ tab: "out" })} className={tab === "out" ? "on" : ""}>Who&apos;s Out Today</Link>
        {canSettings && <Link href={qs({ tab: "settings" })} className={tab === "settings" ? "on" : ""}>Settings</Link>}
      </nav>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      {tab === "register" && <Register sp={sp} qs={qs} />}
      {tab === "requests" && <Requests />}
      {tab === "out" && <WhosOutToday full />}
      {tab === "settings" && <Settings only={setProgs} />}
    </>
  );
}

async function Register({ sp, qs }: { sp: SP; qs: (o: Partial<SP>) => string }) {
  const user = await requireUser();
  const r = await buildRegister(user, sp.m, { programId: sp.p || user.focusProgramId || undefined, streamId: sp.s, moduleId: sp.mod, q: sp.q });
  const prog = r.programs.find((p) => p.id === (sp.p || user.focusProgramId));
  const streamProgs = r.programs.filter((p) => r.progSettings.get(p.id)?.projectLevel !== "PROGRAM");
  const showProject = prog ? r.progSettings.get(prog.id)?.projectLevel !== "PROGRAM" : streamProgs.length > 0;
  const streams = prog ? (showProject ? prog.streams : []) : streamProgs.flatMap((p) => p.streams);
  const stream = streams.find((s) => s.id === sp.s);
  const modules = stream ? stream.modules : (prog ? prog.streams : r.programs.flatMap((p) => p.streams)).flatMap((s) => s.modules);
  const officeRule = [...r.progSettings.values()].some((x) => !x.unmarkedAbsent);
  const shift = (n: number) => { const d = new Date(Date.UTC(r.y, r.m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
  const selfOnly = r.rows.length <= 1 && !r.canEditAny && !["CEO", "CFO", "ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR"].includes(user.orgRole);
  const tsv = registerTable(r).map((x) => x.join("\t")).join("\n");
  const sum = r.rows.reduce((a, x) => { (Object.keys(a) as (keyof typeof a)[]).forEach((k) => (a[k] += x.t[k])); return a; }, { WFO: 0, WFH: 0, CS: 0, L: 0, HL: 0, A: 0 });
  const exportHref = "/attendance/export" + qs({ tab: undefined });
  return (
    <section className="widget">
      <div className="form-row arbar">
        <Link className="btn" href={qs({ m: shift(-1) })} aria-label="Previous month">‹</Link>
        <b className="armonth">{MONTHS[r.m - 1]} {r.y}</b>
        <Link className="btn" href={qs({ m: shift(1) })} aria-label="Next month">›</Link>
        {r.month !== r.today.slice(0, 7) && <Link href={qs({ m: undefined })}>This Month</Link>}
        <span className="grow" />
        <CopyButton text={tsv} />
        <a className="btn" href={exportHref}>Download</a>
      </div>
      {selfOnly ? <p className="muted small">Your own attendance. Mark today as Work From Office, WFH or Client Site; ask for leave under Leave and WFH Requests.</p> : (
        <AutoSubmit>
          <input type="hidden" name="tab" value="register" />
          <input type="hidden" name="m" value={r.month} />
          <label className="small">Program <select name="p" defaultValue={sp.p || user.focusProgramId || ""}><option value="">All</option>{r.programs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select></label>
          {showProject && <label className="small">Project / Stream <select name="s" defaultValue={sp.s ?? ""}><option value="">All</option>{streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
          <label className="small">Module <select name="mod" defaultValue={sp.mod ?? ""}><option value="">All</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select></label>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Find a Person" aria-label="Find a person" />
          <button className="btn">Apply</button>
          {(sp.p || sp.s || sp.mod || sp.q) && <Link href={qs({ p: undefined, s: undefined, mod: undefined, q: undefined })}>Clear</Link>}
        </AutoSubmit>
      )}
      <Legend office={officeRule} />
      <div className="arsum small">
        {r.rows.length} people · WFO {sum.WFO} · WFH {sum.WFH} · Client Site {sum.CS} · Leave {sum.L} · Half Day {sum.HL} · Absent {sum.A} days
        {r.canEditAny && <span className="muted"> · Click a cell to change it. Every change is logged.</span>}
      </div>
      <AttendanceGrid days={r.days} rows={r.rows} />
      {r.canEditAny && r.log.length > 0 && (
        <details className="arlog">
          <summary><b>Change Log</b> <span className="muted small">{r.log.length} changes this month</span></summary>
          <table>
            <thead><tr><th>When</th><th>By</th><th>Person</th><th>Day</th><th>From</th><th>To</th></tr></thead>
            <tbody>{r.log.slice(0, 60).map((l, i) => (
              <tr key={i}><td>{formatDate(l.at)} {l.at.toISOString().slice(11, 16)} UTC</td><td>{l.by}</td><td>{l.person}</td><td>{formatDate(l.date)}</td><td>{l.from || "Blank"}</td><td>{l.to || "Cleared"}</td></tr>
            ))}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}

async function Requests() {
  const user = await requireUser();
  const v = await loadViewer(user);
  const people = await scopedPeople(v, {});
  const ids = people.map((p) => p.id);
  const reqs = await db.leaveRequest.findMany({
    where: { resourceId: { in: ids }, OR: [{ status: "PENDING" }, { to: { gte: utcDate(todayIso()) } }, { createdAt: { gte: ago(30) } }] },
    include: { resource: { include: { allocations: true } }, cover: true }, orderBy: [{ status: "desc" }, { from: "asc" }], take: 200,
  });
  const uids = [...new Set(reqs.flatMap((r) => [r.recommendedById, r.decidedById]).filter(Boolean) as string[])];
  const uname = new Map((await db.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const managed = people.filter((p) => canChangeAttendance(v, asPerson(p)) && p.id !== v.resourceId);
  const me = people.find((p) => p.id === v.resourceId);
  const colleagues = me ? people.filter((p) => p.id !== me.id && p.allocations.some((a) => me.allocations.some((b) => b.programId === a.programId))).slice(0, 80) : [];
  const fields = (
    <>
      <label>Type <select name="type"><option value="LEAVE">Leave</option><option value="WFH">Work From Home (WFH)</option></select></label>
      <label>Leave Type <select name="leaveType"><option value="CASUAL">Casual</option><option value="SICK">Sick</option><option value="EARNED">Earned</option><option value="COMP_OFF">Comp Off</option></select></label>
      <DateInput name="from" label="From" required />
      <DateInput name="to" label="To" required />
      <label><input type="checkbox" name="halfDay" /> Half Day</label>
      <input name="reason" placeholder="Reason" maxLength={500} />
    </>
  );
  return (
    <>
      <div className="cols">
        {me && (
          <section className="widget">
            <header>Request Leave or WFH</header>
            <form action={requestLeave} className="form-row">
              <input type="hidden" name="resourceId" value={me.id} />
              {fields}
              <label>Covering Person <select name="coverId"><option value="">None</option>{colleagues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <button className="btn primary">Send Request</button>
            </form>
            <p className="muted small">Your Module Lead recommends and your Program Manager or People Manager approves. Approved days fill the register.</p>
          </section>
        )}
        {managed.length > 0 && (
          <section className="widget">
            <header>Set Leave or WFH for Someone</header>
            <form action={requestLeave} className="form-row">
              <input type="hidden" name="direct" value="1" />
              <label>Person <select name="resourceId" required>{managed.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              {fields}
              <button className="btn primary">Set and Log</button>
            </form>
            <p className="muted small">For people you manage as People Manager, Program Manager, Module Lead or HR. Approved at once and logged.</p>
          </section>
        )}
      </div>
      <section className="widget">
        <header>Requests <span className="muted">({reqs.length})</span></header>
        <table>
          <thead><tr><th>Person</th><th>Email</th><th>Type</th><th>Dates</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>
            {reqs.map((r) => {
              const p = asPerson(r.resource);
              const decide = r.status === "PENDING" && canDecideLeave(v, p);
              const rec = r.status === "PENDING" && !r.recommendedById && canRecommendLeave(v, p);
              const cancel = ["PENDING", "APPROVED"].includes(r.status) && (v.resourceId === r.resourceId || canChangeAttendance(v, p));
              return (
                <tr key={r.id}>
                  <td><Link href={`/resources/${encodeURIComponent(r.resourceId)}`}>{r.resource.name}</Link></td>
                  <td className="small">{emailOf(people.find((p) => p.id === r.resourceId) ?? r.resource)}</td>
                  <td>{r.type === "WFH" ? "WFH" : `${LT[r.leaveType ?? ""] ?? ""} Leave`}{r.halfDay ? " (Half Day)" : ""}{r.cover && <><br /><span className="muted small">Cover: {r.cover.name}</span></>}</td>
                  <td>{formatDate(r.from)}{r.to.getTime() !== r.from.getTime() && <> to {formatDate(r.to)}</>}</td>
                  <td className="small">{r.reason}</td>
                  <td>
                    <span className={`loz ${r.status === "APPROVED" ? "done" : r.status === "REJECTED" ? "late" : r.status === "CANCELLED" ? "todo" : "risk"}`}>{r.status}</span>
                    <br /><span className="muted small">
                      {r.status === "PENDING" ? (r.recommendedById ? `Recommended by ${uname.get(r.recommendedById)}` : "Awaiting Module Lead") : r.decidedById ? `${r.status === "CANCELLED" ? "Cancelled" : "Decided"} by ${uname.get(r.decidedById)}` : ""}
                      {r.status === "PENDING" && r.createdAt < ago(2) && " · Waiting 2+ Days"}
                    </span>
                  </td>
                  <td>
                    {(decide || rec || cancel) && (
                      <form action={decideLeave} className="form-row">
                        <input type="hidden" name="id" value={r.id} />
                        {decide && <><button className="btn primary" name="decision" value="APPROVE">Approve</button><button className="btn" name="decision" value="REJECT">Reject</button></>}
                        {rec && <button className="btn" name="decision" value="RECOMMEND">Recommend</button>}
                        {cancel && <button className="btn" name="decision" value="CANCEL">Cancel</button>}
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!reqs.length && <tr><td colSpan={7} className="muted">No requests.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

async function Settings({ only }: { only: string[] | null }) {
  const programs = await db.program.findMany({ where: only ? { closedAt: null, id: { in: only } } : { closedAt: null }, orderBy: { number: "asc" } });
  const st = await settingsFor(programs.map((p) => p.id));
  return (
    <section className="widget">
      <header>Attendance Settings per Program</header>
      <p className="muted small">Where the rules were not clear, each program decides. Defaults are what Pulse does today. Program Manager, Portfolio Manager or Admin change them; changes are logged.</p>
      <table>
        <tbody>
          {programs.map((p) => {
            const x = st.get(p.id)!;
            return (
              <tr key={p.id}>
                <td colSpan={5}>
                  <form action={savePeopleSettings} className="form-row">
                    <input type="hidden" name="programId" value={p.id} />
                    <b style={{ minWidth: 140 }}>{p.number} · {p.code}</b>
                    <label className="small">&quot;Project&quot; Filter Means <select name="projectLevel" defaultValue={x.projectLevel}><option value="STREAM">A Stream in the Program (Default)</option><option value="PROGRAM">The Program Itself (No Extra Filter)</option></select></label>
                    <label className="small">Past Day Nobody Marked <select name="unmarkedAbsent" defaultValue={x.unmarkedAbsent ? "ABSENT" : "OFFICE"}><option value="ABSENT">Counts as Absent (Default)</option><option value="OFFICE">Counts as Work From Office</option></select></label>
                    <label className="small">Delivery Manager Changes Attendance and Decides Leave <select name="dmCanEdit" defaultValue={x.dmCanEdit ? "YES" : "NO"}><option value="NO">No, View Only (Default)</option><option value="YES">Yes</option></select></label>
                    <button className="btn primary">Save</button>
                  </form>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
