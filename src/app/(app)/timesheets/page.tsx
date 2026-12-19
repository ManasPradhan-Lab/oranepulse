import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { isCustomer } from "@/lib/permissions";
import { billableHours, emailOf, sheetHours, TS_APPROVERS, TS_FINANCE, TS_HR, TS_LABEL, utcDate, weekStart, type TsStatus } from "@/lib/people";
import { startTimesheet } from "@/server/timesheets/actions";
import { todayIso } from "@/server/people/context";

export const metadata = { title: "Timesheets · Orane Pulse" };
const LOZ: Record<string, string> = { DRAFT: "", SUBMITTED: "risk", PM_APPROVED: "prog", HR_VERIFIED: "prog", PROCESSED: "done", REJECTED: "late" };

export default async function TimesheetsPage({ searchParams }: { searchParams: Promise<{ tab?: string; e?: string; st?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (isCustomer(user.orgRole)) redirect("/");
  const me = await db.resource.findUnique({ where: { userId: user.id }, include: { allocations: { include: { program: true } } } });
  const apprProgs = user.memberships.filter((m) => TS_APPROVERS.includes(m.role)).map((m) => m.programId);
  const isAdminish = ["ADMIN", "PORTFOLIO_MGR"].includes(user.orgRole);
  const hr = TS_HR.includes(user.orgRole), fin = TS_FINANCE.includes(user.orgRole);
  const tabs: [string, string][] = [
    ...(me ? [["mine", "My Timesheets"] as [string, string]] : []),
    ...(apprProgs.length || isAdminish ? [["appr", "Approvals"] as [string, string]] : []),
    ...(hr ? [["hr", "HR Verification"] as [string, string]] : []),
    ...(fin ? [["fin", "Finance Processing"] as [string, string]] : []),
    ...(apprProgs.length || isAdminish || hr || fin || user.orgRole === "CEO" ? [["all", "All Timesheets"] as [string, string]] : []),
  ];
  if (!tabs.length) redirect("/");
  const pref = ["appr", "hr", "fin", "mine", "all"].find((k) => tabs.some(([t]) => t === k))!;
  const tab = tabs.some(([k]) => k === sp.tab) ? sp.tab! : pref;
  const progWhere: Prisma.TimesheetWhereInput = isAdminish || hr || fin || user.orgRole === "CEO" ? {} : { programId: { in: apprProgs } };
  const where: Prisma.TimesheetWhereInput =
    tab === "mine" ? { resourceId: me?.id ?? "-", ...(sp.st ? { status: sp.st } : {}) }
    : tab === "appr" ? { ...progWhere, status: "SUBMITTED", NOT: { resource: { userId: user.id } } }
    : tab === "hr" ? { status: "PM_APPROVED" }
    : tab === "fin" ? { status: "HR_VERIFIED" }
    : { ...progWhere, ...(sp.st ? { status: sp.st } : {}) };
  if (user.focusProgramId) where.programId = user.focusProgramId; // top-bar program switcher
  const sheets = await db.timesheet.findMany({ where, include: { resource: { include: { user: { select: { email: true } } } }, program: true, lines: true }, orderBy: [{ weekStart: "desc" }, { ref: "asc" }], take: 300 });
  const counts = await db.timesheet.groupBy({ by: ["status"], where: tab === "mine" ? { resourceId: me?.id ?? "-", ...(sp.st ? { status: sp.st } : {}) } : progWhere, _count: true });
  const n = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const thisWeek = weekStart(todayIso());
  return (
    <>
      <div className="crumbs">People › Timesheets</div>
      <h1>Timesheets</h1>
      <nav className="tabs">{tabs.map(([k, l]) => <Link key={k} href={`?tab=${k}`} className={tab === k ? "on" : ""}>{l}</Link>)}</nav>
      {sp.e && <p className="err">{sp.e}</p>}
      <div className="flow">
        {(["DRAFT", "SUBMITTED", "PM_APPROVED", "HR_VERIFIED", "PROCESSED"] as TsStatus[]).map((s, i) => (
          <Link key={s} href={`?tab=${tab === "mine" ? "mine" : "all"}&st=${s}`} className="tile"><label>{i + 1}. {TS_LABEL[s]}</label><b>{n(s)}</b><span>{["With the person", "With the Program Manager", "With HR", "With Finance", "Paid or cost posted"][i]}</span></Link>
        ))}
      </div>
      {tab === "mine" && me?.generalManagement && <p className="muted">You are General Management: no timesheet needed. Your salary is company overhead shared by all programs.</p>}
      {tab === "mine" && me && !me.generalManagement && (
        <section className="widget">
          <form action={startTimesheet} className="form-row">
            <label>Week <select name="week">{[0, -7, -14].map((d) => { const w = weekStart(new Date(utcDate(thisWeek).getTime() + d * 864e5).toISOString().slice(0, 10)); return <option key={w} value={w}>Week of {formatDate(w)}</option>; })}</select></label>
            <label>Program <select name="programId">{me.allocations.map((a) => <option key={a.programId} value={a.programId}>{a.program.code}</option>)}</select></label>
            <button className="btn primary" disabled={!me.allocations.length}>Open Timesheet</button>
            <span className="muted small">A new week starts as a draft filled from your planned tasks and allocation. Submit by Monday 12:00.</span>
          </form>
        </section>
      )}
      <section className="widget">
        <table>
          <thead><tr><th>Ref</th><th>Person</th><th>Email</th><th>Program</th><th>Week</th><th>Hours</th><th>Billable</th><th>Status</th></tr></thead>
          <tbody>
            {sheets.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/timesheets/${s.id}`}>{s.ref}</Link></td>
                <td><Link href={`/resources/${encodeURIComponent(s.resourceId)}`}>{s.resource.name}</Link></td>
                <td className="small">{emailOf(s.resource)}</td>
                <td>{s.program.code}</td><td>{formatDate(s.weekStart)}</td>
                <td>{sheetHours(s.lines)}</td><td>{billableHours(s.lines)}</td>
                <td><span className={`loz ${LOZ[s.status]}`}>{TS_LABEL[s.status as TsStatus]}</span>{s.payBatch && <span className="muted small"> {s.payBatch}</span>}</td>
              </tr>
            ))}
            {!sheets.length && <tr><td colSpan={7} className="muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
