// Who's Out Today: people in the viewer's scope on leave, half day, WFH or at a client site today, plus long leave and
// upcoming approved leave. `full` = the Attendance tab; otherwise a slim strip for MyPulse and dashboards.
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ATT, addDaysIso, emailOf, utcDate, type AttCode } from "@/lib/people";
import { loadViewer, scopedPeople, todayIso } from "@/server/people/context";

export async function WhosOutToday({ full = false }: { full?: boolean }) {
  const user = await requireUser();
  if (user.orgRole.startsWith("CUST_")) return null;
  const v = await loadViewer(user);
  const people = await scopedPeople(v, { attendanceOnly: true });
  const ids = people.map((p) => p.id);
  const today = todayIso();
  const [marks, upcoming] = await Promise.all([
    db.attendance.findMany({ where: { resourceId: { in: ids }, date: utcDate(today), code: { in: ["L", "HL", "WFH", "CS", "A"] } } }),
    db.leaveRequest.findMany({
      where: { resourceId: { in: ids }, status: "APPROVED", type: "LEAVE", from: { gt: utcDate(today), lte: utcDate(addDaysIso(today, 14)) } },
      include: { resource: true, cover: true }, orderBy: { from: "asc" }, take: 20,
    }),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const longLeave = people.filter((p) => p.status === "LONG_LEAVE" && p.leaveFrom && p.leaveTo && p.leaveFrom <= utcDate(today) && p.leaveTo >= utcDate(today));
  const out = [
    ...marks.map((m) => ({ id: m.resourceId, name: byId.get(m.resourceId)?.name ?? "", code: m.code as AttCode, when: "" })),
    ...longLeave.filter((p) => !marks.some((m) => m.resourceId === p.id)).map((p) => ({ id: p.id, name: p.name, code: "L" as AttCode, when: `Long leave till ${formatDate(p.leaveTo)}` })),
  ].sort((a, b) => ["L", "HL", "A", "WFH", "CS"].indexOf(a.code) - ["L", "HL", "A", "WFH", "CS"].indexOf(b.code));

  const chip = (x: (typeof out)[number]) => (
    <Link key={x.id + x.code} href={`/resources/${encodeURIComponent(x.id)}`} className="outchip" title={`${ATT[x.code].label}${x.when ? " · " + x.when : ""}`}>
      <i style={{ background: ATT[x.code].bg, color: ATT[x.code].fg }}>{ATT[x.code].short}</i>{x.name}
    </Link>
  );
  if (!full) {
    if (!out.length) return null;
    return (
      <div className="outstrip small">
        <b>Who&apos;s Out Today</b> {out.slice(0, 6).map(chip)}
        {out.length > 6 && <Link href="/attendance?tab=out">+{out.length - 6} more</Link>}
      </div>
    );
  }
  return (
    <div className="cols">
      <section className="widget">
        <header>Out or Remote Today · {formatDate(today)} <span className="muted">({out.length})</span></header>
        <table>
          <thead><tr><th>Person</th><th>Email</th><th>Status</th><th>Note</th></tr></thead>
          <tbody>
            {out.map((x) => <tr key={x.id + x.code}><td><Link href={`/resources/${encodeURIComponent(x.id)}`}>{x.name}</Link></td><td className="small">{byId.get(x.id) ? emailOf(byId.get(x.id)!) : ""}</td><td>{chip(x)}</td><td className="muted small">{x.when}</td></tr>)}
            {!out.length && <tr><td colSpan={3} className="muted">Everyone in your teams is in office or not marked yet.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="widget">
        <header>Approved Leave, Next 14 Days</header>
        <table>
          <thead><tr><th>Person</th><th>Email</th><th>From</th><th>To</th><th>Cover</th></tr></thead>
          <tbody>
            {upcoming.map((l) => <tr key={l.id}><td><Link href={`/resources/${encodeURIComponent(l.resourceId)}`}>{l.resource.name}</Link></td><td className="small">{byId.get(l.resourceId) ? emailOf(byId.get(l.resourceId)!) : l.resource.email ?? ""}</td><td>{formatDate(l.from)}</td><td>{formatDate(l.to)}</td><td>{l.cover?.name}</td></tr>)}
            {!upcoming.length && <tr><td colSpan={4} className="muted">None.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
