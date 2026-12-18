import Link from "next/link";
import { pct } from "@/lib/progress";
import { formatDate } from "@/lib/dates";
import { Rag, Bar, Lozenge } from "@/components/Shell";
import type { CurrentUser } from "@/lib/auth";
import { fmtMoney, daysBetween } from "@/lib/insight/finance";
import type { ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, StatusDonut, ProgressCurve, delta, NextBill } from "../blocks";

export function pickProgram(S: ProgramStat[], code: string | undefined, user: CurrentUser) {
  if (code) return S.find((s) => s.p.code === code);
  const lead = user.memberships.find((m) => m.role === "PROGRAM_MGR" || m.role === "DELIVERY_MGR");
  return S.find((s) => s.p.id === lead?.programId) ?? S.find((s) => s.p.type === "PROJECT") ?? S[0];
}

export function ProgramPicker({ S, on, link }: { S: ProgramStat[]; on: string; link: (code: string) => string }) {
  if (S.length < 2) return null;
  return <div className="chips">{S.map((s) => <Link key={s.p.id} href={link(s.p.code)} className={s.p.code === on ? "chip on" : "chip"}>{s.p.code}</Link>)}</div>;
}

export function ProgramDash({ S, code, user }: { S: ProgramStat[]; code?: string; user: CurrentUser }) {
  const s = pickProgram(S, code, user);
  if (!s) return <p className="muted">No program to show.</p>;
  const late = s.tasks.filter((t) => t.kind !== "SECTION" && t.status !== "COMPLETE" && t.pctComplete < 1 && t.plannedEnd && t.plannedEnd < s.asOf)
    .sort((a, b) => a.plannedEnd!.getTime() - b.plannedEnd!.getTime());
  const modCode = new Map(s.modules.map((m) => [m.id, m.code]));
  return (
    <>
      <ProgramPicker S={S} on={s.p.code} link={(c) => href.dashboard("program", { p: c })} />
      <h2 className="h2">{s.p.number} · {s.p.name} <span className="muted small">As of {formatDate(s.asOf)}</span></h2>
      <div className="tiles">
        <Tile label="Overall Progress" v={pct(s.r.actual)} sub={<>expected {pct(s.r.expected)} · {delta(s.r.actual, s.r.expected)}</>} href={href.program(s.p.code)} />
        <Tile label="Health" v={<Rag r={s.rag} />} sub={`${s.streams.filter((x) => x.rag === "R").length} streams off track`} />
        <Tile label="Tasks Done" v={`${s.r.done.toLocaleString("en-US")}/${s.r.count.toLocaleString("en-US")}`} sub={`${s.r.late} late`} href={`/reports/delay?p=${s.p.code}`} tone={s.r.late ? "bad" : undefined} />
        <Tile label="Open Dependencies" v={s.openDeps.length} sub={`${s.openDeps.filter((d) => d.ownerSide === "CUSTOMER").length} waiting on customer`} href={`/reports/dependencies?p=${s.p.code}`} />
        <Tile label="Open Risks" v={s.openRisks.length} sub={`${s.openRisks.filter((r) => /high|critical/i.test(r.severity ?? "")).length} high`} />
        {s.fin && <Tile label="Margin" v={<>{Math.round(s.fin.marginPct * 100)}% <Rag r={s.fin.marginRag} /></>} sub={`EV ${fmtMoney(s.fin.ev, s.p.currency)} · target ${s.fin.target}%`} href={href.pnl(s.p.code)} />}
        {s.fin && <div className="tile"><label>Next Billing</label><NextBill s={s} /></div>}
      </div>
      <div className="cols">
        <Widget title="Progress S-Curve"><ProgressCurve s={s} /></Widget>
        <Widget title="Task Status"><StatusDonut tasks={s.tasks} asOf={s.asOf} /></Widget>
      </div>
      <Widget title="Streams and Modules">
        <table>
          <thead><tr><th>Stream / Module</th><th className="num">Weight</th><th>Progress</th><th className="num">Actual</th><th className="num">Expected</th><th className="num">Done</th><th className="num">Late</th><th>Health</th></tr></thead>
          <tbody>
            {s.streams.map((st) => [
              <tr key={st.id} className="group"><td><b>{st.name}</b></td><td className="num">{st.weightPct}%</td><td><Bar actual={st.r.actual} expected={st.r.expected} /></td><td className="num">{pct(st.r.actual)}</td><td className="num">{pct(st.r.expected)}</td><td className="num">{st.r.done}/{st.r.count}</td><td className="num">{st.r.late}</td><td><Rag r={st.rag} /></td></tr>,
              ...s.modules.filter((m) => m.streamId === st.id && m.r.count).map((m) => (
                <tr key={m.id}><td className="indent"><Link href={href.dashboard("module", { p: s.p.code, m: m.code })}>{m.code} · {m.name}</Link></td><td className="num">{m.weightPct}%</td><td><Bar actual={m.r.actual} expected={m.r.expected} /></td><td className="num">{pct(m.r.actual)}</td><td className="num">{pct(m.r.expected)}</td><td className="num">{m.r.done}/{m.r.count}</td><td className="num">{m.r.late}</td><td><Rag r={m.rag} /></td></tr>
              )),
            ])}
          </tbody>
        </table>
      </Widget>
      <div className="cols">
        <Widget title="Milestones">
          <table>
            <thead><tr><th>Milestone</th><th>Due</th><th className="num">Done</th><th>Health</th></tr></thead>
            <tbody>
              {s.milestones.map((m) => (
                <tr key={m.id}><td><Link href={href.milestone(s.p.code, m.id)}>{m.ref ?? m.code} · {m.name}</Link></td><td className={`nw ${m.due && m.due < s.asOf && m.r.actual < 1 ? "late-text" : ""}`}>{formatDate(m.due)}</td><td className="num">{m.taskCount ? pct(m.r.actual) : "–"}</td><td><Rag r={m.rag} /></td></tr>
              ))}
            </tbody>
          </table>
        </Widget>
        <Widget title={<>Most Late Tasks <span className="muted">({late.length})</span></>} right={<Link href={`/reports/delay?p=${s.p.code}`}>Delay Analysis</Link>}>
          <table>
            <tbody>
              {late.slice(0, 12).map((t) => (
                <tr key={t.id}><td><Link href={href.task(t.id)}>{t.ref} · {t.title.slice(0, 70)}</Link><div className="muted small">{modCode.get(t.moduleId)} · {t.ownerName ?? "No owner"}</div></td><td className="nw late-text">{daysBetween(t.plannedEnd!, s.asOf)} days</td><td><Lozenge s="LATE" /></td></tr>
              ))}
              {!late.length && <tr><td className="muted">Nothing late.</td></tr>}
            </tbody>
          </table>
        </Widget>
      </div>
    </>
  );
}
