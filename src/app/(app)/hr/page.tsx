import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { HR_STAGES, monthlyCost, REQ_STATUS_LOZ, STAGE_LABEL, utilisation, canHrEdit, canSeePay } from "@/lib/people";
import { fillFromBench, raiseResourceRequest } from "@/server/people/actions";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions, getOptionsMap } from "@/server/masters/options";
import { addCandidate, importCandidates, interviewFeedback, moveCandidate, saveJd, saveTargets, scheduleInterview, updateRequest } from "@/server/hr/actions";
import { DateInput } from "@/components/DateInput";

export const metadata = { title: "HR · Orane Pulse" };
const ago = (days: number) => new Date(Date.now() - days * 864e5);
type Tab = "dash" | "bench" | "requests" | "pipeline" | "interviews" | "jd" | "cv" | "targets";
const LABEL: Record<Tab, string> = { dash: "Dashboard", bench: "Bench", requests: "Resource Requests", pipeline: "Pipeline", interviews: "Interviews", jd: "JD Vault", cv: "Resume Vault", targets: "Targets" };

function tabsFor(roles: Role[]): Tab[] {
  const has = (...r: Role[]) => roles.some((x) => r.includes(x));
  if (has("HR_HEAD", "ADMIN")) return ["dash", "bench", "requests", "pipeline", "interviews", "jd", "cv", "targets"];
  if (has("HR_EXEC")) return ["dash", "requests", "pipeline", "interviews", "jd", "cv", "bench"];
  const t: Tab[] = [];
  if (has("CEO", "CFO", "PORTFOLIO_MGR")) t.push("dash");
  if (has("CEO", "CFO", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD")) t.push("requests");
  if (has("CEO", "CFO", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR")) t.push("bench");
  if (has("PORTFOLIO_MGR", "PROGRAM_MGR")) t.push("pipeline");
  if (has("PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD", "PORTFOLIO_MGR")) t.push("interviews");
  return t;
}

export default async function HrPage({ searchParams }: { searchParams: Promise<{ tab?: string; e?: string; ok?: string; q?: string; req?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const roles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  const tabs = tabsFor(roles);
  if (!tabs.length) redirect("/");
  const tab = (tabs.includes(sp.tab as Tab) ? sp.tab : tabs[0]) as Tab;
  const ed = canHrEdit(user.orgRole);
  return (
    <>
      <div className="crumbs">People › HR</div>
      <h1>HR <span className="muted small">{LABEL[tab]}</span></h1>
      <nav className="tabs">{tabs.map((t) => <Link key={t} href={`?tab=${t}`} className={t === tab ? "on" : ""}>{LABEL[t]}</Link>)}</nav>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      {tab === "dash" && <Dash money={canSeePay(user.orgRole)} />}
      {tab === "bench" && <Bench money={canSeePay(user.orgRole)} />}
      {tab === "requests" && <Requests ed={ed} userId={user.id} roles={roles} memberships={user.memberships} orgRole={user.orgRole} />}
      {tab === "pipeline" && <Pipeline ed={ed} req={sp.req} />}
      {tab === "interviews" && <Interviews ed={ed} name={user.name} />}
      {tab === "jd" && <Jd ed={ed} />}
      {tab === "cv" && <Cv ed={ed} q={sp.q} />}
      {tab === "targets" && <Targets />}
    </>
  );
}

async function stats() {
  const [people, reqs, cands, tgt, toVerify, filled] = await Promise.all([
    db.resource.findMany({ where: { status: { not: "EXITED" }, isShared: false }, include: { allocations: true } }),
    db.resourceRequest.findMany({ where: { status: { in: ["OPEN", "SOURCING"] } } }),
    db.candidate.count({ where: { stage: { notIn: ["JOINED", "REJECTED", "DROPPED"] } } }),
    db.hrTarget.findUnique({ where: { id: "CURRENT" } }),
    db.timesheet.count({ where: { status: "PM_APPROVED" } }),
    db.resourceRequest.findMany({ where: { status: "FILLED", filledAt: { not: null } } }),
  ]);
  // General Management (company overhead, all programs) is neither billable nor on the bench.
  const gm = people.filter((p) => p.generalManagement);
  const delivery = people.filter((p) => !p.generalManagement);
  const booked = delivery.map((p) => p.allocations.reduce((a, x) => a + x.pct, 0));
  const bench = delivery.filter((p) => p.status === "BENCH" || p.allocations.length === 0);
  const tat = filled.length ? Math.round(filled.reduce((a, q) => a + (q.filledAt!.getTime() - q.createdAt.getTime()) / 864e5, 0) / filled.length) : null;
  const qStart = new Date(Date.UTC(new Date().getUTCFullYear(), Math.floor(new Date().getUTCMonth() / 3) * 3, 1));
  const hired = await db.candidate.count({ where: { stage: "JOINED", updatedAt: { gte: qStart } } });
  return { people, reqs, cands, tgt: tgt ?? { quarter: "This Quarter", hires: 12, tatDays: 35, utilPct: 85, benchPct: 5 }, toVerify, util: utilisation(booked), bench, gm, tat, hired };
}

async function Dash({ money }: { money: boolean }) {
  const s = await stats();
  const cost = s.people.reduce((a, p) => a + monthlyCost(p.compType, p.compAmount ? Number(p.compAmount) : null), 0);
  const gmCost = s.gm.reduce((a, p) => a + monthlyCost(p.compType, p.compAmount ? Number(p.compAmount) : null), 0);
  const benchCost = s.bench.reduce((a, p) => a + monthlyCost(p.compType, p.compAmount ? Number(p.compAmount) : null), 0);
  return (
    <div className="tiles">
      <Link className="tile" href="/resources"><label>Headcount</label><b>{s.people.length}</b><span>active, excluding shared staff</span></Link>
      <div className="tile"><label>Utilisation</label><b>{Math.round(s.util)}%</b><span>target {s.tgt.utilPct}%</span></div>
      <Link className="tile" href="?tab=bench"><label>On Bench</label><b>{s.bench.length}</b><span>{Math.round((100 * s.bench.length) / Math.max(1, s.people.length))}% · target under {s.tgt.benchPct}%{money ? ` · ${Math.round(benchCost).toLocaleString("en-IN")} a month` : ""}</span></Link>
      <Link className="tile" href="?tab=requests"><label>Under Recruitment</label><b>{s.reqs.length}</b><span>{s.cands} candidates in pipeline</span></Link>
      <div className="tile"><label>Turnaround Time</label><b>{s.tat ?? "–"}{s.tat != null && <small> days</small>}</b><span>raised to filled · target {s.tgt.tatDays} days</span></div>
      <div className="tile"><label>Hiring Target</label><b>{s.hired}/{s.tgt.hires}</b><span>{s.tgt.quarter}</span></div>
      <Link className="tile" href="/timesheets?tab=hr"><label>Timesheets to Verify</label><b>{s.toVerify}</b><span>PM approved, waiting for HR</span></Link>
      <Link className="tile" href="/resources?gm=1"><label>General Management</label><b>{s.gm.length}</b><span>company overhead, no timesheet{money ? ` · ${Math.round(gmCost).toLocaleString("en-IN")} a month` : ""}</span></Link>
      {money && <div className="tile"><label>Total HR Cost</label><b>{Math.round(cost / 1000).toLocaleString("en-IN")}k</b><span>a month (hourly x 22 x 6)</span></div>}
    </div>
  );
}

async function Bench({ money }: { money: boolean }) {
  const s = await stats();
  const open = await db.resourceRequest.findMany({ where: { status: { in: ["OPEN", "SOURCING"] } }, include: { program: true }, orderBy: { createdAt: "asc" } });
  const leaving = await db.resource.findMany({ where: { status: { in: ["NOTICE", "RESIGNED", "LONG_LEAVE"] } }, orderBy: { name: "asc" } });
  return (
    <>
      <section className="widget">
        <header>On Bench <span className="muted">({s.bench.length})</span></header>
        <table>
          <thead><tr><th>Person</th><th>Email</th><th>Designation</th><th>Since</th><th>Reason</th>{money && <th>Monthly Cost</th>}<th>Fill a Request</th></tr></thead>
          <tbody>
            {s.bench.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/resources/${encodeURIComponent(p.id)}`}>{p.name}</Link></td><td className="small">{p.email ?? ""}</td><td>{p.designation}</td><td>{formatDate(p.benchFrom)}</td><td className="small">{p.statusNote}</td>
                {money && <td>{p.compAmount ? Math.round(monthlyCost(p.compType, Number(p.compAmount))).toLocaleString("en-IN") : ""}</td>}
                <td>{open.length > 0 && (
                  <form action={fillFromBench} className="form-row">
                    <input type="hidden" name="resourceId" value={p.id} />
                    <select name="requestId">{open.map((q) => <option key={q.id} value={q.id}>{q.ref} · {q.designation} ({q.pct}%)</option>)}</select>
                    <button className="btn">Fill</button>
                  </form>
                )}</td>
              </tr>
            ))}
            {!s.bench.length && <tr><td colSpan={6} className="muted">Nobody on the bench.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="widget">
        <header>Leaving or on Long Leave</header>
        <table><tbody>
          {leaving.map((p) => <tr key={p.id}><td><Link href={`/resources/${encodeURIComponent(p.id)}`}>{p.name}</Link></td><td>{p.status.replace("_", " ").toLowerCase()}</td><td>{p.lastDay ? `Last day ${formatDate(p.lastDay)}` : p.leaveFrom ? `${formatDate(p.leaveFrom)} to ${formatDate(p.leaveTo)}` : ""}</td></tr>)}
          {!leaving.length && <tr><td className="muted">None.</td></tr>}
        </tbody></table>
      </section>
    </>
  );
}

async function Requests({ ed, roles, memberships, orgRole }: { ed: boolean; userId: string; roles: Role[]; memberships: { programId: string; role: Role }[]; orgRole: Role }) {
  const all = ["ADMIN", "HR_HEAD", "HR_EXEC", "CEO", "CFO", "PORTFOLIO_MGR"].includes(orgRole);
  const progs = memberships.map((m) => m.programId);
  const reqs = await db.resourceRequest.findMany({
    where: all ? {} : { programId: { in: progs } },
    include: { program: true, replaces: true, filledBy: true, jd: true, candidates: true }, orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 200,
  });
  const recruiters = ed ? await db.user.findMany({ where: { orgRole: { in: ["HR_HEAD", "HR_EXEC"] } }, select: { id: true, name: true } }) : [];
  const jds = ed ? await db.jobDescription.findMany({ where: { status: "APPROVED" }, orderBy: { ref: "asc" } }) : [];
  const canRaise = roles.some((r) => ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "HR_HEAD"].includes(r));
  const raiseProgs = await db.program.findMany({ where: ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(orgRole) ? { closedAt: null } : { closedAt: null, id: { in: memberships.filter((m) => m.role === "PROGRAM_MGR").map((m) => m.programId) } }, orderBy: { number: "asc" } });
  const recName = new Map(recruiters.map((r) => [r.id, r.name]));
  return (
    <>
      {canRaise && raiseProgs.length > 0 && (
        <section className="widget">
          <header>Raise a Resource Request</header>
          <form action={raiseResourceRequest} className="form-row">
            <select name="programId">{raiseProgs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
            <select name="type"><option value="NEW">New</option><option value="REPLACEMENT">Replacement</option><option value="BACKFILL">Backfill</option></select>
            <MasterSelect name="designation" options={await getOptions("designation")} blank="" required aria-label="Role / Designation" />
            <input name="pct" type="number" min={10} max={100} step={10} defaultValue={100} style={{ width: 70 }} aria-label="Allocation %" />%
            <DateInput name="needBy" label="Needed By" />
            <input name="reason" placeholder="Reason" />
            <button className="btn primary">Raise</button>
          </form>
        </section>
      )}
      <section className="widget">
        <table>
          <thead><tr><th>Ref</th><th>Program</th><th>Need</th><th>Type</th><th>%</th><th>Needed By</th><th>Age</th><th>Pipeline</th><th>Status</th>{ed && <th />}</tr></thead>
          <tbody>
            {reqs.map((q) => (
              <tr key={q.id}>
                <td>{q.ref}</td><td>{q.program.code}</td>
                <td>{q.designation}{q.replaces && <><br /><span className="muted small">replaces {q.replaces.name}</span></>}{q.reason && <><br /><span className="muted small">{q.reason}</span></>}</td>
                <td>{q.type.toLowerCase()}</td><td>{q.pct}</td><td>{formatDate(q.needBy)}</td>
                <td>{Math.floor(((q.filledAt ?? new Date()).getTime() - q.createdAt.getTime()) / 864e5)} d</td>
                <td><Link href={`?tab=pipeline&req=${q.id}`}>{q.candidates.length} candidates</Link></td>
                <td><span className={`loz ${REQ_STATUS_LOZ[q.status]}`}>{q.status}</span>{q.filledBy && <><br /><span className="small">{q.filledBy.name}</span></>}{q.recruiterId && <><br /><span className="muted small">{recName.get(q.recruiterId)}</span></>}</td>
                {ed && <td>{["OPEN", "SOURCING"].includes(q.status) && (
                  <form action={updateRequest} className="form-row">
                    <input type="hidden" name="id" value={q.id} />
                    <select name="status" defaultValue={q.status}><option value="OPEN">Open</option><option value="SOURCING">Sourcing</option><option value="CANCELLED">Cancelled</option></select>
                    <select name="recruiterId" defaultValue={q.recruiterId ?? ""}><option value="">Recruiter</option>{recruiters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
                    <select name="jdId" defaultValue={q.jdId ?? ""}><option value="">JD</option>{jds.map((j) => <option key={j.id} value={j.id}>{j.ref} {j.title}</option>)}</select>
                    <button className="btn">Save</button>
                  </form>
                )}</td>}
              </tr>
            ))}
            {!reqs.length && <tr><td colSpan={10} className="muted">No requests.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

async function Pipeline({ ed, req }: { ed: boolean; req?: string }) {
  const cands = await db.candidate.findMany({ where: { ...(req ? { requestId: req } : {}), stage: { notIn: ["REJECTED", "DROPPED"] } }, include: { request: true }, orderBy: { updatedAt: "desc" }, take: 300 });
  const open = await db.resourceRequest.findMany({ where: { status: { in: ["OPEN", "SOURCING"] } }, orderBy: { ref: "asc" } });
  const opts = ed ? await getOptionsMap(["designation", "hrSource"]) : { designation: [], hrSource: [] };
  return (
    <>
      {ed && (
        <section className="widget">
          <header>Add Candidate</header>
          <form action={addCandidate} className="form-row">
            <input name="name" placeholder="Name" required /><input name="email" placeholder="Email" /><MasterSelect name="designation" options={opts.designation} blank="Designation" aria-label="Designation" />
            <input name="skills" placeholder="Skills" /><input name="experience" type="number" step="0.5" placeholder="Years" style={{ width: 80 }} />
            <MasterSelect name="source" options={opts.hrSource} blank="Source" aria-label="Source" />
            <select name="requestId" defaultValue={req ?? ""}><option value="">Request</option>{open.map((q) => <option key={q.id} value={q.id}>{q.ref} {q.designation}</option>)}</select>
            <button className="btn primary">Add</button>
          </form>
        </section>
      )}
      <div className="board">
        {HR_STAGES.map((st) => (
          <section key={st} className="widget lane">
            <header>{STAGE_LABEL[st]} <span className="muted">({cands.filter((c) => c.stage === st).length})</span></header>
            {cands.filter((c) => c.stage === st).map((c) => {
              const i = HR_STAGES.indexOf(st);
              return (
                <div key={c.id} className="card">
                  <b>{c.name}</b> <span className="muted small">{c.ref}</span>
                  <div className="small">{c.designation}{c.experience ? ` · ${c.experience} y` : ""}</div>
                  <div className="muted small">{c.request?.ref} {c.source}</div>
                  {ed && st !== "JOINED" && (
                    <form action={moveCandidate} className="form-row">
                      <input type="hidden" name="id" value={c.id} />
                      <button className="btn" name="stage" value={HR_STAGES[i + 1]}>→ {STAGE_LABEL[HR_STAGES[i + 1]]}</button>
                      <button className="btn" name="stage" value="REJECTED">Reject</button>
                    </form>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}

async function Interviews({ ed, name }: { ed: boolean; name: string }) {
  const list = await db.interview.findMany({ where: ed ? {} : { panel: { has: name } }, include: { candidate: { include: { request: true } } }, orderBy: [{ status: "desc" }, { at: "asc" }], take: 200 });
  const cands = ed ? await db.candidate.findMany({ where: { stage: { notIn: ["JOINED", "REJECTED", "DROPPED"] } }, orderBy: { name: "asc" } }) : [];
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60e3).toISOString().slice(11, 16);
  return (
    <>
      {ed && (
        <section className="widget">
          <header>Schedule Interview</header>
          <form action={scheduleInterview} className="form-row">
            <select name="candidateId">{cands.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.ref})</option>)}</select>
            <select name="round"><option value="L1">L1 Technical</option><option value="L2">L2 Managerial</option><option value="CLIENT">Client Interview</option><option value="HR">HR</option></select>
            <DateInput name="date" label="Date" required /><input name="time" type="time" defaultValue="10:00" aria-label="Time (IST)" />
            <select name="mode"><option value="VIDEO">Video</option><option value="IN_PERSON">In Person</option><option value="PHONE">Phone</option></select>
            <input name="panel" placeholder="Panel names, comma separated" style={{ minWidth: 240 }} />
            <button className="btn primary">Schedule</button>
          </form>
        </section>
      )}
      <section className="widget">
        <table>
          <thead><tr><th>When (IST)</th><th>Candidate</th><th>Round</th><th>Panel</th><th>Status</th><th>Feedback</th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td>{formatDate(i.at)} {ist(i.at)}{i.status === "SCHEDULED" && i.at < ago(1) && <><br /><span className="loz late">Feedback Late</span></>}</td>
                <td>{i.candidate.name}<br /><span className="muted small">{i.candidate.request?.ref}</span></td>
                <td>{STAGE_LABEL[i.round] ?? i.round}</td><td className="small">{i.panel.join(", ")}</td>
                <td><span className="loz">{i.status}</span></td>
                <td>{i.status === "DONE" ? <span className="small">{i.rating}/5 · {i.recommendation} {i.notes && `· ${i.notes}`}</span> : (
                  <form action={interviewFeedback} className="form-row">
                    <input type="hidden" name="id" value={i.id} />
                    <select name="rating" defaultValue="3">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
                    <select name="recommendation"><option value="HIRE">Hire</option><option value="HOLD">Hold</option><option value="REJECT">Reject</option></select>
                    <input name="notes" placeholder="Notes" /><button className="btn">Save</button>
                  </form>
                )}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={6} className="muted">No interviews.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

async function Jd({ ed }: { ed: boolean }) {
  const jds = await db.jobDescription.findMany({ orderBy: { ref: "asc" } });
  const opts = ed ? await getOptionsMap(["designation", "location"]) : { designation: [], location: [] };
  const form = (j?: (typeof jds)[number]) => (
    <form action={saveJd} className="stack">
      <input type="hidden" name="id" value={j?.id ?? ""} />
      <div className="form-row">
        <input name="title" defaultValue={j?.title} placeholder="Title" required /><MasterSelect name="designation" options={opts.designation} current={j?.designation} blank="Designation" aria-label="Designation" />
        <input name="experience" defaultValue={j?.experience ?? ""} placeholder="Experience" /><MasterSelect name="location" options={opts.location} current={j?.location} blank="Location" aria-label="Location" />
      </div>
      <input name="skills" defaultValue={j?.skills ?? ""} placeholder="Skills" />
      <textarea name="summary" defaultValue={j?.summary ?? ""} rows={4} placeholder="Responsibilities and requirements" />
      <button className="btn primary">{j ? "Save New Version" : "Add JD"}</button>
    </form>
  );
  return (
    <>
      {jds.map((j) => (
        <details key={j.id} className="widget">
          <summary><b>{j.ref}</b> {j.title} <span className="muted small">v{j.version} · {j.experience} · {j.location} · updated {formatDate(j.updatedAt)}</span></summary>
          <p className="small">{j.skills}</p><p className="small pre">{j.summary}</p>
          {ed && form(j)}
        </details>
      ))}
      {ed && <section className="widget"><header>New JD</header>{form()}</section>}
    </>
  );
}

async function Cv({ ed, q }: { ed: boolean; q?: string }) {
  const where = q ? { OR: ["name", "skills", "designation", "location"].map((k) => ({ [k]: { contains: q, mode: "insensitive" as const } })) } : {};
  const cands = await db.candidate.findMany({ where, include: { request: true }, orderBy: { createdAt: "desc" }, take: 300 });
  return (
    <section className="widget">
      <form className="form-row"><input type="hidden" name="tab" value="cv" /><input name="q" defaultValue={q ?? ""} placeholder="Search name, skill, role, place" style={{ minWidth: 280 }} /><button className="btn">Search</button></form>
      <table>
        <thead><tr><th>Ref</th><th>Name</th><th>Designation</th><th>Skills</th><th>Years</th><th>Location</th><th>Source</th><th>Stage</th><th>Request</th></tr></thead>
        <tbody>{cands.map((c) => <tr key={c.id}><td>{c.ref}</td><td>{c.name}<br /><span className="muted small">{c.email}</span></td><td>{c.designation}</td><td className="small">{c.skills}</td><td>{c.experience}</td><td>{c.location}</td><td>{c.source}</td><td>{STAGE_LABEL[c.stage]}</td><td>{c.request?.ref}</td></tr>)}</tbody>
      </table>
      {ed && (
        <form action={importCandidates} className="form-row" style={{ marginTop: 12 }}>
          <input type="file" name="file" accept=".csv,text/csv" required /><button className="btn primary">Import Candidates</button><a className="btn" href="/hr/template">Download Template</a>
        </form>
      )}
    </section>
  );
}

async function Targets() {
  const t = (await db.hrTarget.findUnique({ where: { id: "CURRENT" } })) ?? { quarter: "Q4 FY27 (Jan to Mar 2027)", hires: 12, tatDays: 35, utilPct: 85, benchPct: 5 };
  return (
    <section className="widget">
      <form action={saveTargets} className="stack">
        <label>Quarter <input name="quarter" defaultValue={t.quarter} /></label>
        <label>Hires This Quarter <input name="hires" type="number" defaultValue={t.hires} /></label>
        <label>Turnaround Time (Days) <input name="tatDays" type="number" defaultValue={t.tatDays} /></label>
        <label>Utilisation Target % <input name="utilPct" type="number" defaultValue={t.utilPct} /></label>
        <label>Bench Under % <input name="benchPct" type="number" defaultValue={t.benchPct} /></label>
        <button className="btn primary">Save Targets</button>
      </form>
      <p className="muted small">Defaults (12 hires a quarter, 35 days, 85%, bench under 5%) are proposals until Manas confirms them.</p>
    </section>
  );
}
