// Reports (pulse-v1 work.js vRep): Delay Analysis, Weekly Status Report, Dependency Ageing. Plan data only (no money).
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { pct } from "@/lib/progress";
import { Rag } from "@/components/Shell";
import { loadPrograms } from "@/server/insight/data";
import { depTitle, lateCause, CAUSES, CAUSE_COLOR, AGE_BANDS, ageBand, ragWord, type Cause } from "@/lib/insight/reports";
import { daysBetween } from "@/lib/insight/finance";
import { Tile, Widget, Tabs } from "@/components/insight/blocks";
import { HBars, C } from "@/components/insight/charts";
import { CopyButton } from "@/components/insight/CopyButton";
import { ProgramPicker, pickProgram } from "@/components/insight/dash/Program";
import { href } from "@/lib/insight/links";

export const metadata = { title: "Reports · Orane Pulse" };
const ALLOWED = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"];
const TABS = [{ id: "delay", label: "Delay Analysis" }, { id: "status", label: "Weekly Status Report" }, { id: "dependencies", label: "Dependency Ageing" }];

export default async function ReportPage({ params, searchParams }: { params: Promise<{ tab: string }>; searchParams: Promise<{ p?: string }> }) {
  const { tab } = await params;
  const { p: code } = await searchParams;
  const user = await requireUser();
  if (![user.orgRole, ...user.memberships.map((m) => m.role)].some((r) => ALLOWED.includes(r))) redirect("/");
  if (!TABS.some((t) => t.id === tab)) notFound();
  const S = (await loadPrograms(user)).filter((s) => ALLOWED.includes(s.role));
  const s = pickProgram(S, code, user);
  if (!s) return <p className="muted">No program to report on.</p>;
  const q = `?p=${encodeURIComponent(s.p.code)}`;
  const asOf = s.asOf;
  const modCode = new Map(s.modules.map((m) => [m.id, m.code]));

  // Late tasks with cause.
  const gaps = await db.taskGap.findMany({ where: { task: { module: { stream: { programId: s.p.id } } } }, select: { taskId: true, gap: { select: { gapCode: true } } } });
  const gapsOf = new Map<string, string[]>();
  for (const g of gaps) gapsOf.set(g.taskId, [...(gapsOf.get(g.taskId) ?? []), g.gap.gapCode]);
  const custWords = [s.p.customer?.short, s.p.customer?.name?.split(" ")[0], "Customer"].filter(Boolean) as string[];
  const late = s.tasks
    .filter((t) => t.kind !== "SECTION" && t.status !== "COMPLETE" && t.pctComplete < 1 && t.plannedEnd && t.plannedEnd < asOf)
    .map((t) => ({ t, d: daysBetween(t.plannedEnd!, asOf), c: lateCause({ id: t.id, side: t.side, ownerName: t.ownerName, gapCodes: gapsOf.get(t.id) ?? [] }, s.openDeps, custWords) }));
  const byC = Object.fromEntries(CAUSES.map((c) => [c, late.filter((x) => x.c === c).length])) as Record<Cause, number>;
  const tot = late.length || 1;

  let body: React.ReactNode;
  if (tab === "delay") {
    const byM = new Map<string, { n: number; d: number; c: Record<Cause, number> }>();
    for (const x of late) {
      const k = modCode.get(x.t.moduleId) ?? "?";
      const v = byM.get(k) ?? { n: 0, d: 0, c: { Customer: 0, Internal: 0, Contractor: 0 } };
      v.n++; v.d += x.d; v.c[x.c] += x.d; byM.set(k, v);
    }
    const mods = [...byM.entries()].sort((a, b) => b[1].d - a[1].d);
    const worst = [...late].sort((a, b) => b.d - a.d).slice(0, 25);
    const custDeps = s.openDeps.filter((d) => d.ownerSide === "CUSTOMER").sort((a, b) => (a.raisedOn?.getTime() ?? 0) - (b.raisedOn?.getTime() ?? 0));
    const text = `${s.p.name} is ${pct(s.r.actual)} complete against ${pct(s.r.expected)} expected on ${formatDate(asOf)}, a gap of ${Math.round((s.r.expected - s.r.actual) * 100)} points (${ragWord(s.rag)}).

${late.length.toLocaleString("en-US")} tasks are past their planned end. ${Math.round((byC.Customer / tot) * 100)}% are waiting on the customer (customer-owned or blocked by an open customer dependency), ${Math.round((byC.Internal / tot) * 100)}% are internal and ${Math.round((byC.Contractor / tot) * 100)}% sit with contractors.

Most delay sits in ${mods.slice(0, 3).map(([m, v]) => `${m} (${v.n} tasks, ${v.d} delay days)`).join(", ") || "no module"}.

${custDeps.length} customer dependencies are open. The oldest: ${custDeps.slice(0, 3).map((d) => `${d.ref} ${depTitle(d).slice(0, 60)} (raised ${formatDate(d.raisedOn)})`).join("; ") || "none"}.`;
    body = (
      <>
        <div className="tiles">
          <Tile label="Tasks Past Due" v={late.length.toLocaleString("en-US")} sub={s.p.code} tone={late.length ? "bad" : undefined} />
          <Tile label="Waiting on Customer" v={byC.Customer} sub={`${Math.round((byC.Customer / tot) * 100)}% of late tasks`} />
          <Tile label="Internal" v={byC.Internal} sub={`${Math.round((byC.Internal / tot) * 100)}% of late tasks`} />
          <Tile label="Average Delay" v={`${Math.round(late.reduce((a, x) => a + x.d, 0) / tot)} days`} sub="per late task" />
        </div>
        <div className="cols">
          <Widget title="Delay Days by Module and Cause">
            <HBars rows={mods.slice(0, 12).map(([m, v]) => ({ label: m, href: href.dashboard("module", { p: s.p.code, m }), segs: CAUSES.map((c) => ({ v: v.c[c], color: CAUSE_COLOR[c], title: `${c}: ${v.c[c]} days` })), right: `${v.n} tasks · ${v.d.toLocaleString("en-US")} days` }))} />
            <div className="legend">{CAUSES.map((c) => <span key={c}><i className="sw" style={{ background: CAUSE_COLOR[c] }} />{c}</span>)}</div>
          </Widget>
          <Widget title="Draft Delay Report" right={<CopyButton targetId="dr-txt" />}>
            <div className="note" id="dr-txt">{text}</div>
            <p className="muted small">Written from plan dates and the dependency register. Edit it after copying.</p>
          </Widget>
        </div>
        <Widget title="Most Delayed Tasks" right={<a href={`/api/insight/late?p=${s.p.code}`}>Download CSV</a>}>
          <table>
            <thead><tr><th>Task</th><th>Owner</th><th>Planned End</th><th className="num">Days Late</th><th className="num">Done</th><th>Cause</th></tr></thead>
            <tbody>
              {worst.map((x) => (
                <tr key={x.t.id}><td><Link href={href.task(x.t.id)}>{x.t.ref} · {x.t.title.slice(0, 80)}</Link><div className="muted small">{modCode.get(x.t.moduleId)}</div></td><td>{x.t.ownerName ?? "–"}</td><td className="nw">{formatDate(x.t.plannedEnd)}</td><td className="num late-text">{x.d}</td><td className="num">{pct(x.t.pctComplete)}</td>
                  <td><span className={`loz ${x.c === "Customer" ? "late" : x.c === "Internal" ? "risk" : "prog"}`}>{x.c}</span></td></tr>
              ))}
              {!worst.length && <tr><td colSpan={6} className="muted">Nothing late.</td></tr>}
            </tbody>
          </table>
        </Widget>
      </>
    );
  } else if (tab === "status") {
    const soon = s.milestones.filter((m) => m.due && m.due >= asOf && daysBetween(asOf, m.due) <= 60);
    const high = s.openRisks.filter((r) => /high|critical/i.test(r.severity ?? ""));
    const text = `Weekly Status Report · ${s.p.name} · Week Ending ${formatDate(asOf)}

Overall: ${ragWord(s.rag)} · ${pct(s.r.actual)} actual vs ${pct(s.r.expected)} expected.

Streams
${s.streams.map((x) => `• ${x.name} (${x.weightPct}%): ${pct(x.r.actual)} vs ${pct(x.r.expected)} · ${ragWord(x.rag)}`).join("\n")}

Milestones due in the next 60 days
${soon.map((m) => `• ${m.ref ?? m.code} ${m.name} · due ${formatDate(m.due)} · ${m.taskCount ? pct(m.r.actual) : "no tasks"} done · ${ragWord(m.rag)}`).join("\n") || "• None"}

Late tasks: ${late.length.toLocaleString("en-US")} (${byC.Customer} waiting on the customer).
Open dependencies: ${s.openDeps.length} (${s.openDeps.filter((d) => d.ownerSide === "CUSTOMER").length} on the customer side).
High risks open: ${high.length}${high.length ? "\n" + high.slice(0, 5).map((r) => `• ${r.ref ?? ""} ${r.title}`).join("\n") : ""}`;
    body = (
      <Widget title={`Weekly Status Report · Week Ending ${formatDate(asOf)}`} right={<CopyButton targetId="st-txt" />}>
        <div className="tiles">
          <Tile label="Overall" v={<>{pct(s.r.actual)} <Rag r={s.rag} /></>} sub={`expected ${pct(s.r.expected)}`} />
          <Tile label="Milestones in 60 Days" v={soon.length} sub={`${soon.filter((m) => m.rag === "R").length} red`} />
          <Tile label="Late Tasks" v={late.length} sub={`${byC.Customer} waiting on customer`} href={`/reports/delay${q}`} />
          <Tile label="High Risks" v={high.length} sub={`${s.openRisks.length} open in total`} />
        </div>
        <div className="note" id="st-txt">{text}</div>
      </Widget>
    );
  } else {
    const open = s.openDeps;
    const cnt = AGE_BANDS.map((_, i) => open.filter((d) => ageBand(d.raisedOn, asOf) === i).length);
    const oldest = [...open].sort((a, b) => (a.raisedOn?.getTime() ?? 0) - (b.raisedOn?.getTime() ?? 0)).slice(0, 20);
    const closed = await db.dependency.count({ where: { programId: s.p.id, status: { not: "OPEN" } } });
    body = (
      <>
        <div className="cols">
          <Widget title="Open Dependencies by Age">
            <HBars rows={AGE_BANDS.map(([l], i) => ({ label: l, segs: [{ v: cnt[i], color: i > 2 ? C.red : i > 1 ? C.amber : C.actual, title: `${cnt[i]}` }], right: String(cnt[i]) }))} />
          </Widget>
          <Widget title="By Side">
            <table><tbody>
              {["CUSTOMER", "INTERNAL", "CONTRACTOR"].map((side) => <tr key={side}><td>{side[0] + side.slice(1).toLowerCase()}</td><td className="num"><b>{open.filter((d) => (d.ownerSide ?? "INTERNAL") === side).length}</b></td></tr>)}
            </tbody></table>
            <p className="muted small">{open.length} open · {closed} closed.</p>
          </Widget>
        </div>
        <Widget title="Oldest Open Dependencies">
          <table>
            <thead><tr><th>Ref</th><th>What</th><th>Side</th><th>Owner</th><th>Raised</th><th className="num">Age</th></tr></thead>
            <tbody>
              {oldest.map((d) => { const age = d.raisedOn ? daysBetween(d.raisedOn, asOf) : 0; return (
                <tr key={d.id}><td><Link href={href.dependency(s.p.code, d.id)}>{d.ref}</Link></td><td>{depTitle(d)}</td><td>{d.ownerSide ?? "–"}</td><td>{d.customerOwner ?? d.internalOwner ?? d.owner ?? "–"}</td><td className="nw">{formatDate(d.raisedOn)}</td><td className={`num ${age > 30 ? "late-text" : ""}`}>{age} days</td></tr>
              ); })}
              {!oldest.length && <tr><td colSpan={6} className="muted">No open dependencies.</td></tr>}
            </tbody>
          </table>
        </Widget>
      </>
    );
  }

  return (
    <>
      <div className="crumbs">Reports › {TABS.find((t) => t.id === tab)!.label}</div>
      <h1>Reports</h1>
      <Tabs items={TABS.map((t) => ({ ...t, href: `/reports/${t.id}${q}` }))} on={tab} />
      <ProgramPicker S={S} on={s.p.code} link={(c) => `/reports/${tab}?p=${encodeURIComponent(c)}`} />
      {body}
    </>
  );
}
