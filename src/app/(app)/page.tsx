import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { isCustomer, programScope } from "@/lib/permissions";
import { pct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";
import { BUCKETS, bucket, greeting, type Bucket } from "@/lib/insight/mypulse";
import { inboxFor } from "@/server/insight/inbox";
import { CustomerOverview } from "@/components/insight/CustomerOverview";
import { href } from "@/lib/insight/links";
import { assignedTo } from "@/lib/assignees";

export const metadata = { title: "MyPulse · Orane Pulse" };
const MANAGER = ["CEO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"];

export default async function MyPulse() {
  const user = await requireUser();
  if (isCustomer(user.orgRole)) return <CustomerOverview user={user} />;
  const now = new Date();
  const scope = programScope(user);
  const inScope = scope === "ALL" ? {} : { module: { stream: { programId: { in: scope } } } };
  const mine = await db.task.findMany({
    where: { kind: "TASK", ...assignedTo(user.id), ...inScope },
    include: { module: { include: { stream: { include: { program: { select: { code: true } } } } } }, parent: { select: { title: true } } },
    orderBy: { plannedEnd: "asc" }, take: 500,
  });
  const groups = new Map<Bucket, typeof mine>();
  for (const t of mine) { const b = bucket(t, now); groups.set(b, [...(groups.get(b) ?? []), t]); }
  const n = (b: Bucket) => groups.get(b)?.length ?? 0;

  const isMgr = [user.orgRole, ...user.memberships.map((m) => m.role)].some((r) => MANAGER.includes(r));
  const ledModules = await db.module.findMany({ where: { leadId: user.id }, select: { id: true } });
  const team = isMgr
    ? await db.task.findMany({
        where: { kind: "TASK", status: { not: "COMPLETE" }, plannedEnd: { lt: now }, ...(ledModules.length && user.orgRole === "MODULE_LEAD" ? { moduleId: { in: ledModules.map((m) => m.id) } } : inScope) },
        include: { module: { include: { stream: { include: { program: { select: { code: true } } } } } } },
        orderBy: { plannedEnd: "asc" }, take: 12,
      })
    : [];
  // Personal actions from General meetings (town halls, no program): not tasks, so they are listed here (M6).
  const actions = await db.meetingAction.findMany({ where: { ownerId: user.id, done: false, taskId: null }, include: { meeting: { select: { id: true, title: true, ref: true } } }, orderBy: [{ due: "asc" }, { createdAt: "asc" }], take: 30 });
  const inbox = await inboxFor(user, now);
  const favorites = await db.favorite.findMany({ where: { userId: user.id }, orderBy: { label: "asc" } });

  return (
    <>
      <div className="crumbs">MyPulse</div>
      <h1>{greeting(now)}, {user.name.split(" ")[0]}</h1>
      <p className="muted">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>

      <div className="tiles">
        <Tile label="Overdue" v={n("OVERDUE")} sub="past planned end" bad={n("OVERDUE") > 0} />
        <Tile label="Due Today" v={n("TODAY")} sub="planned end today" />
        <Tile label="Due This Week" v={n("WEEK")} sub="next 7 days" />
        <Tile label="In Progress" v={n("IN_PROGRESS")} sub={`${mine.filter((t) => t.status !== "COMPLETE").length} open tasks${actions.length ? ` · ${actions.length} meeting actions` : ""}`} />
        <Tile label="Inbox" v={inbox.length} sub={`${inbox.filter((i) => i.kind === "Approval").length} approvals waiting`} />
      </div>

      <div className="wk">
        <div>
          <section className="widget">
            <header>My Tasks <span className="muted">({mine.filter((t) => t.status !== "COMPLETE").length} open)</span></header>
            {!mine.length && <p className="muted">Nothing is assigned to you yet.</p>}
            {BUCKETS.map((b) => {
              const L = groups.get(b.id) ?? [];
              if (!L.length) return null;
              return (
                <div key={b.id}>
                  <div className="grp"><span className={`loz ${b.loz}`}>{b.label}</span> <span className="muted small">{L.length}</span></div>
                  <table>
                    <tbody>
                      {L.slice(0, b.id === "LATER" ? 10 : 30).map((t) => (
                        <tr key={t.id}>
                          <td><Link href={href.task(t.id)}>{t.title}</Link><div className="muted small">{t.ref} · {t.module.stream.program.code} {t.module.code}{t.parent ? ` · ${t.parent.title.slice(0, 60)}` : ""}</div></td>
                          <td className="nw">{formatDate(t.plannedEnd)}</td>
                          <td className="num">{pct(t.pctComplete)}</td>
                          <td><Lozenge s={b.id === "OVERDUE" ? "LATE" : t.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </section>
          {actions.length > 0 && (
            <section className="widget">
              <header>My Meeting Actions <span className="muted">({actions.length}, from General meetings)</span></header>
              <table>
                <tbody>
                  {actions.map((x) => (
                    <tr key={x.id}>
                      <td><Link href={`/meetings/${x.meeting.id}#actions`}>{x.title}</Link><div className="muted small">{x.meeting.ref ? `${x.meeting.ref} · ` : ""}{x.meeting.title}</div></td>
                      <td className={`nw ${x.due && x.due < now ? "late-text" : ""}`}>{x.due ? formatDate(x.due) : "No due date"}</td>
                      <td>{x.due && x.due < now ? <Lozenge s="LATE" /> : <Lozenge s="NOT_STARTED" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {isMgr && (
            <section className="widget">
              <header>Team Lines Past Due <span className="muted">(oldest first)</span></header>
              <table>
                <thead><tr><th>Task</th><th>Owner</th><th>Planned End</th><th className="num">Done</th></tr></thead>
                <tbody>
                  {team.map((t) => (
                    <tr key={t.id}>
                      <td><Link href={href.task(t.id)}>{t.ref} · {t.title.slice(0, 80)}</Link><div className="muted small">{t.module.stream.program.code} {t.module.code}</div></td>
                      <td>{t.ownerName ?? "–"}</td><td className="nw late-text">{formatDate(t.plannedEnd)}</td><td className="num">{pct(t.pctComplete)}</td>
                    </tr>
                  ))}
                  {!team.length && <tr><td colSpan={4} className="muted">Nothing past due.</td></tr>}
                </tbody>
              </table>
            </section>
          )}
        </div>
        <div>
          <section className="widget">
            <header>Inbox</header>
            {inbox.length ? inbox.slice(0, 15).map((i, k) => (
              <Link key={k} className="ibx" href={i.href}>
                <span className={`loz ${i.kind === "Approval" ? "risk" : i.kind === "Escalation" ? "late" : "prog"}`}>{i.kind}</span>
                <span>{i.text}<small>{i.sub}</small></span>
              </Link>
            )) : <p className="muted">Nothing waiting on you.</p>}
          </section>
          <section className="widget">
            <header>Favorites</header>
            {favorites.length ? favorites.map((f) => <Link key={f.id} className="ibx" href={f.path}><span>★ {f.label}</span></Link>)
              : <p className="muted small">Star any page with ☆ in the top bar (or press F) to pin it here.</p>}
          </section>
        </div>
      </div>
    </>
  );
}

function Tile({ label, v, sub, bad }: { label: string; v: number | string; sub: string; bad?: boolean }) {
  return <div className="tile"><label>{label}</label><b className={bad ? "late-text" : ""}>{v}</b><span>{sub}</span></div>;
}
