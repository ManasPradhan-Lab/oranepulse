import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canView, isCustomer } from "@/lib/permissions";
import { emailOf, noEmailCls, NO_EMAIL_TITLE, canSeePay, GM_LABEL, GM_LEVEL, gmCell, isOrgOverhead, projectCount, STAFF_STATUS, monthlyCost, type StaffStatus } from "@/lib/people";
import { filterOptions, loadViewer, scopedPeople } from "@/server/people/context";
import { importResources } from "@/server/people/import";
import { AutoSubmit } from "@/components/people/AutoSubmit";
import { WhosOutToday } from "@/components/people/WhosOut";
import { BulkBar, BulkSelectAll } from "@/components/people/BulkBar";
import { getOptionsMap } from "@/server/masters/options";
import { db } from "@/lib/db";
import { canStaff } from "@/lib/people";
import { replacementCandidates } from "@/server/handover/core";
import { canHandOver, handoverRights } from "@/lib/handover";

export const metadata = { title: "Resources · Orane Pulse" };
type SP = { p?: string; s?: string; mod?: string; q?: string; st?: string; gm?: string; e?: string; ok?: string };

export default async function ResourcesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!sp.p && user.focusProgramId) sp.p = user.focusProgramId; // top-bar program switcher
  const roles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  if (isCustomer(user.orgRole) || !roles.some((r) => canView(r, "RESOURCES"))) redirect("/attendance");
  const v = await loadViewer(user);
  const all = await scopedPeople(v, { programId: user.focusProgramId ?? undefined, includeExited: sp.st === "EXITED" });
  const programs = await filterOptions(all);
  let rows = await scopedPeople(v, { programId: sp.p, streamId: sp.s, moduleId: sp.mod, q: sp.q, includeExited: sp.st === "EXITED" });
  if (sp.st) rows = rows.filter((r) => r.status === sp.st);
  if (sp.gm === "1") rows = rows.filter((r) => r.generalManagement); // HR dashboard tile
  const money = canSeePay(user.orgRole);
  const canImport = ["ADMIN", "HR_HEAD", "HR_EXEC"].includes(user.orgRole);
  const prog = programs.find((p) => p.id === sp.p);
  const streams = prog ? prog.streams : programs.flatMap((p) => p.streams);
  const modules = (streams.find((s) => s.id === sp.s)?.modules) ?? streams.flatMap((s) => s.modules);
  const count = (st: string) => all.filter((r) => r.status === st).length;
  const over = all.filter((r) => r.allocations.reduce((a, x) => a + x.pct, 0) > 100).length;
  // Bulk update (Manas, 19 Dec): for those who can edit people or allocate.
  const mayStaff = roles.some(canStaff);
  const canBulk = mayStaff || ["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR"].includes(user.orgRole);
  const canManager = ["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole);
  const bulk = canBulk ? {
    ...(await getOptionsMap(["designation", "resourceType", "location", "contractorCompany", "projectRole"])),
    managers: canManager ? await db.user.findMany({ where: { active: true, NOT: { orgRole: { in: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE", "CONTRACTOR"] } } }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
    statuses: Object.entries(STAFF_STATUS).map(([value, x]) => ({ value, label: x.label })),
    programs: !mayStaff ? [] : (await db.program.findMany({
      where: ["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole) ? { closedAt: null } : { closedAt: null, id: { in: user.memberships.filter((m) => m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR").map((m) => m.programId) } },
      orderBy: { number: "asc" }, select: { id: true, number: true, code: true, streams: { select: { modules: { select: { id: true, code: true }, orderBy: { code: "asc" } } } } },
    })).map((p) => ({ id: p.id, label: `${p.number} · ${p.code}`, modules: p.streams.flatMap((s) => s.modules) })),
    canManager, canStatus: mayStaff,
    replacements: mayStaff ? (await replacementCandidates(null)).map((c) => ({ id: c.id, label: c.label })) : [],
  } : null;
  return (
    <>
      <div className="crumbs">People › Resources</div>
      <h1>Resources{canHandOver(handoverRights(user)) && <Link className="btn sm" style={{ marginLeft: 12, verticalAlign: "middle" }} href="/handover">Responsibility Handover</Link>}</h1>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      <WhosOutToday />
      <div className="tiles">
        <Link className="tile" href="/resources"><label>People</label><b>{all.length}</b><span>in your view</span></Link>
        <Link className="tile" href="?st=BENCH"><label>On Bench</label><b>{count("BENCH")}</b><span>HR matches them to requests</span></Link>
        <Link className="tile" href="?st=NOTICE"><label>Notice Period</label><b>{count("NOTICE") + count("RESIGNED")}</b><span>leaving</span></Link>
        <Link className="tile" href="?st=LONG_LEAVE"><label>Long Leave</label><b>{count("LONG_LEAVE")}</b><span>{over} over-allocated</span></Link>
      </div>
      <section className="widget">
        <AutoSubmit>
          <label className="small">Program <select name="p" defaultValue={sp.p ?? ""}><option value="">All</option>{programs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select></label>
          <label className="small">Project / Stream <select name="s" defaultValue={sp.s ?? ""}><option value="">All</option>{streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="small">Module <select name="mod" defaultValue={sp.mod ?? ""}><option value="">All</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select></label>
          <label className="small">Status <select name="st" defaultValue={sp.st ?? ""}><option value="">All</option>{Object.entries(STAFF_STATUS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select></label>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Find a Person or Role" />
          <button className="btn">Apply</button>
        </AutoSubmit>
        {bulk && <BulkBar o={bulk} />}
        <table>
          <thead><tr>{bulk && <th className="bulk-col"><BulkSelectAll /></th>}<th>Name</th><th>Email</th><th>Designation</th><th>Type</th><th>Location</th><th>Allocation (Project Role)</th><th>No. of Projects</th><th>Total</th><th>People Manager</th><th title="Yes (Organization) = all programs, no allocation. Yes (Project) = allocated without a module, the program carries the cost. Neither fills a timesheet.">General Management</th><th>Status</th>{money && <th>Monthly Cost</th>}</tr></thead>
          <tbody>
            {rows.map((r) => {
              const tot = r.allocations.reduce((a, x) => a + x.pct, 0);
              const st = STAFF_STATUS[r.status as StaffStatus] ?? STAFF_STATUS.ACTIVE;
              return (
                <tr key={r.id}>
                  {bulk && <td className="bulk-col"><input type="checkbox" className="bulk-pick" value={r.id} aria-label={`Select ${r.name}`} /></td>}
                  <td className={noEmailCls(emailOf(r))} title={emailOf(r) ? undefined : NO_EMAIL_TITLE}><Link href={`/resources/${encodeURIComponent(r.id)}`}><b>{r.name}</b></Link></td>
                  <td className="small">{emailOf(r) ? <a href={`mailto:${emailOf(r)}`}>{emailOf(r)}</a> : <span className="no-email" title={NO_EMAIL_TITLE}>Not set</span>}</td>
                  <td>{r.designation}</td><td>{r.resourceType}</td><td>{r.location}</td>
                  <td className="small">{isOrgOverhead(r) ? <span className="loz prog" title={`${GM_LEVEL.ORG.label}: ${GM_LEVEL.ORG.help}`}>{GM_LABEL}</span> : r.allocations.map((a) => `${a.program.code}${a.module ? " " + a.module.code : ""} ${a.pct}%${a.projectRole ? ` (${a.projectRole})` : ""}`).join(" · ")}</td>
                  <td className="num" data-sort={projectCount(r.allocations)}>{projectCount(r.allocations)}</td>
                  <td data-sort={isOrgOverhead(r) ? 100 : tot}>{isOrgOverhead(r) ? <span className="loz done" title={`${GM_LABEL}: all programs`}>GM</span> : <span className={`loz ${tot > 100 ? "late" : tot === 0 ? "risk" : tot < 100 ? "prog" : "done"}`}>{tot}%</span>}</td>
                  <td>{r.manager?.name}</td>
                  <td>{gmCell(r)}</td>
                  <td><span className={`loz ${st.loz}`}>{st.label}</span></td>
                  {money && <td>{r.compAmount ? Math.round(monthlyCost(r.compType, Number(r.compAmount))).toLocaleString("en-IN") : ""}</td>}
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={13} className="muted">Nobody matches.</td></tr>}
          </tbody>
        </table>
      </section>
      {canImport && (
        <section className="widget">
          <header>Import Resources</header>
          <form action={importResources} className="form-row">
            <input type="file" name="file" accept=".csv,text/csv" required />
            <button className="btn primary">Import</button>
            <a className="btn" href="/resources/template" download>Download Template</a>
          </form>
          <p className="muted small">CSV (save the Excel template as CSV). Rows match on Resource ID, else on Email; existing people are updated, new ones added. Allocation over 100% is refused for that row. General Management: Organization (or Yes), Project, or No (blank keeps it). Organization gets no program allocation; Project is allocated without a module.</p>
        </section>
      )}
    </>
  );
}
