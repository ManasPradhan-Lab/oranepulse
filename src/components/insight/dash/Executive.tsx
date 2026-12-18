import Link from "next/link";
import { pct } from "@/lib/progress";
import { formatDate } from "@/lib/dates";
import { Rag } from "@/components/Shell";
import { fmtMoney } from "@/lib/insight/finance";
import type { ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, ProgramTable, StatusDonut, portfolioProgress, delta } from "../blocks";
import { Donut, C } from "../charts";

const SEV = [{ k: "Critical", color: "#AE2E24" }, { k: "High", color: C.red }, { k: "Medium", color: C.amber }, { k: "Low", color: C.green }];

export function Executive({ S }: { S: ProgramStat[] }) {
  const money = S.some((s) => s.money);
  const cur = S.find((s) => s.fin)?.p.currency ?? "USD";
  const g = portfolioProgress(S);
  const value = S.reduce((a, s) => a + (s.fin?.contractValue ?? 0), 0);
  const risks = S.flatMap((s) => s.openRisks.map((r) => ({ r, s })));
  const asOf = S[0]?.asOf ?? new Date();
  const soon = S.flatMap((s) => s.milestones.filter((m) => m.due && m.due >= s.asOf && m.due.getTime() - s.asOf.getTime() <= 60 * 864e5).map((m) => ({ m, s })))
    .sort((a, b) => a.m.due!.getTime() - b.m.due!.getTime());
  return (
    <>
      <div className="tiles">
        <Tile label="Active Programs" v={S.length} sub={`${new Set(S.map((s) => s.p.portfolioId)).size} portfolios`} />
        {money && <Tile label="Contract Value" v={fmtMoney(value, cur)} sub="programs you can see" href="/dashboards/cfo" />}
        <Tile label="Portfolio Progress" v={pct(g.actual)} sub={<>expected {pct(g.expected)} · {delta(g.actual, g.expected)}{g.byValue ? " · by value" : ""}</>} />
        <Tile label="Off Track" v={S.filter((s) => s.rag === "R").length} sub={`${S.filter((s) => s.rag === "A").length} at risk`} tone={S.some((s) => s.rag === "R") ? "bad" : undefined} />
        <Tile label="Tasks Past Due" v={S.reduce((a, s) => a + s.r.late, 0).toLocaleString("en-US")} sub="all programs" href="/reports/delay" />
        <Tile label="Open Dependencies" v={S.reduce((a, s) => a + s.openDeps.length, 0)} sub={`${risks.filter((x) => /high|critical/i.test(x.r.severity ?? "")).length} high risks open`} href="/reports/dependencies" />
      </div>
      <Widget title="Programs"><ProgramTable S={S} money={money} /></Widget>
      <div className="cols">
        <Widget title="Task Status, All Programs"><StatusDonut tasks={S.flatMap((s) => s.tasks)} asOf={asOf} /></Widget>
        <Widget title="Open Risks by Severity">
          <Donut label="open risks" center={String(risks.length)} parts={SEV.map((x) => ({ label: x.k, value: risks.filter((r) => (r.r.severity ?? "Medium").toLowerCase() === x.k.toLowerCase()).length, color: x.color }))} />
        </Widget>
      </div>
      <Widget title="Milestones in the Next 60 Days">
        <table>
          <thead><tr><th>Program</th><th>Milestone</th><th>Due</th><th className="num">Done</th><th>Health</th></tr></thead>
          <tbody>
            {soon.map(({ m, s }) => (
              <tr key={m.id}><td>{s.p.code}</td><td><Link href={href.milestone(s.p.code, m.id)}>{m.ref ?? m.code} · {m.name}</Link></td><td className="nw">{formatDate(m.due)}</td><td className="num">{m.taskCount ? pct(m.r.actual) : "–"}</td><td><Rag r={m.rag} /></td></tr>
            ))}
            {!soon.length && <tr><td colSpan={5} className="muted">None due.</td></tr>}
          </tbody>
        </table>
      </Widget>
    </>
  );
}
