import Link from "next/link";
import { pct } from "@/lib/progress";
import { Rag, Bar } from "@/components/Shell";
import { rag } from "@/lib/progress";
import { fmtMoney } from "@/lib/insight/finance";
import type { ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, ProgramTable, portfolioProgress } from "../blocks";
import { HBars, C } from "../charts";

export function Portfolio({ S }: { S: ProgramStat[] }) {
  const money = S.some((s) => s.money);
  const groups = [...new Map(S.map((s) => [s.p.portfolioId, s.p.portfolio])).values()];
  return (
    <>
      <div className="tiles">
        {groups.map((pf) => {
          const P = S.filter((s) => s.p.portfolioId === pf.id);
          const g = portfolioProgress(P);
          const v = P.reduce((a, s) => a + (s.fin?.contractValue ?? 0), 0);
          return <Tile key={pf.id} label={pf.name} v={<>{pct(g.actual)} <Rag r={rag(g.actual, g.expected)} /></>} sub={<>{P.length} programs · expected {pct(g.expected)}{money && v ? ` · ${fmtMoney(v, P[0].p.currency)}` : ""}</>} />;
        })}
      </div>
      {groups.map((pf) => (
        <Widget key={pf.id} title={`${pf.name} Portfolio`}>
          <ProgramTable S={S.filter((s) => s.p.portfolioId === pf.id)} money={money} />
        </Widget>
      ))}
      <div className="cols">
        <Widget title="Late Tasks by Program">
          <HBars rows={S.map((s) => ({ label: s.p.code, href: href.dashboard("program", { p: s.p.code }), segs: [{ v: s.r.late, color: C.red, title: `${s.r.late} late` }], right: `${s.r.late} late` }))} />
        </Widget>
        <Widget title="Streams Off Track">
          <table>
            <tbody>
              {S.flatMap((s) => s.streams.filter((x) => x.rag === "R" || x.rag === "A").map((x) => (
                <tr key={x.id}><td><Link href={href.dashboard("program", { p: s.p.code })}>{s.p.code} · {x.name}</Link></td><td><Bar actual={x.r.actual} expected={x.r.expected} /></td><td className="num">{pct(x.r.actual)}</td><td><Rag r={x.rag} /></td></tr>
              )))}
            </tbody>
          </table>
        </Widget>
      </div>
    </>
  );
}
