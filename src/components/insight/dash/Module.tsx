import Link from "next/link";
import { pct } from "@/lib/progress";
import { formatDate } from "@/lib/dates";
import { Rag, Lozenge } from "@/components/Shell";
import type { CurrentUser } from "@/lib/auth";
import { daysBetween } from "@/lib/insight/finance";
import type { ProgramStat } from "@/server/insight/data";
import { href } from "@/lib/insight/links";
import { Tile, Widget, StatusDonut, delta } from "../blocks";
import { HBars, C } from "../charts";
import { pickProgram } from "./Program";

export function ModuleDash({ S, code, mod, user }: { S: ProgramStat[]; code?: string; mod?: string; user: CurrentUser }) {
  // Default: the first module this person leads, else the first module with tasks in their program.
  const led = S.flatMap((s) => s.modules.filter((m) => m.leadId === user.id).map((m) => ({ s, m })));
  const s = code ? S.find((x) => x.p.code === code) : led[0]?.s ?? pickProgram(S, undefined, user);
  if (!s) return <p className="muted">No program to show.</p>;
  const m = s.modules.find((x) => x.code === mod) ?? led.find((x) => x.s === s)?.m ?? s.modules.find((x) => x.r.count);
  if (!m) return <p className="muted">This program has no modules yet.</p>;
  const asOf = s.asOf;
  const leaf = m.tasks.filter((t) => t.kind !== "SECTION");
  const open = leaf.filter((t) => t.status !== "COMPLETE" && t.pctComplete < 1);
  const late = open.filter((t) => t.plannedEnd && t.plannedEnd < asOf).sort((a, b) => a.plannedEnd!.getTime() - b.plannedEnd!.getTime());
  const next = open.filter((t) => t.plannedEnd && t.plannedEnd >= asOf && daysBetween(asOf, t.plannedEnd) <= 14).sort((a, b) => a.plannedEnd!.getTime() - b.plannedEnd!.getTime());
  const owners = new Map<string, { open: number; late: number; done: number }>();
  for (const t of leaf) {
    const k = t.ownerName || "No Owner";
    const o = owners.get(k) ?? { open: 0, late: 0, done: 0 };
    if (t.status === "COMPLETE" || t.pctComplete >= 1) o.done++; else { o.open++; if (t.plannedEnd && t.plannedEnd < asOf) o.late++; }
    owners.set(k, o);
  }
  const ownerRows = [...owners.entries()].sort((a, b) => b[1].late - a[1].late || b[1].open - a[1].open).slice(0, 12);
  const mine = S.flatMap((x) => x.modules.filter((y) => y.r.count && (y.leadId === user.id || x === s)).map((y) => ({ x, y })));
  return (
    <>
      <div className="chips">
        {mine.map(({ x, y }) => <Link key={y.id} href={href.dashboard("module", { p: x.p.code, m: y.code })} className={y.id === m.id ? "chip on" : "chip"}>{S.length > 1 ? `${x.p.code} ` : ""}{y.code}</Link>)}
      </div>
      <h2 className="h2">{s.p.code} · {m.name} <span className="muted small">{m.streamName}</span></h2>
      <div className="tiles">
        <Tile label="Progress" v={<>{pct(m.r.actual)} <Rag r={m.rag} /></>} sub={<>expected {pct(m.r.expected)} · {delta(m.r.actual, m.r.expected)}</>} href={href.module(s.p.code, m.code)} />
        <Tile label="Open Tasks" v={open.length} sub={`${m.r.done} done of ${m.r.count}`} />
        <Tile label="Late" v={late.length} sub="past planned end" tone={late.length ? "bad" : undefined} />
        <Tile label="Due in 14 Days" v={next.length} sub="planned end" />
      </div>
      <div className="cols">
        <Widget title="Task Status"><StatusDonut tasks={m.tasks} asOf={asOf} /></Widget>
        <Widget title="Workload by Owner">
          <HBars rows={ownerRows.map(([n, o]) => ({ label: n.slice(0, 28), segs: [{ v: o.late, color: C.red, title: `${o.late} late` }, { v: o.open - o.late, color: C.actual, title: `${o.open - o.late} open on time` }, { v: o.done, color: C.green, title: `${o.done} done` }], right: `${o.open} open · ${o.late} late` }))} />
        </Widget>
      </div>
      <div className="cols">
        <Widget title={<>Late Tasks <span className="muted">({late.length})</span></>}>
          <TaskList L={late.slice(0, 15)} asOf={asOf} lateCol />
        </Widget>
        <Widget title="Due in the Next 14 Days"><TaskList L={next.slice(0, 15)} asOf={asOf} /></Widget>
      </div>
    </>
  );
}

function TaskList({ L, asOf, lateCol }: { L: ProgramStat["tasks"]; asOf: Date; lateCol?: boolean }) {
  if (!L.length) return <p className="muted">None.</p>;
  return (
    <table>
      <tbody>
        {L.map((t) => (
          <tr key={t.id}>
            <td><Link href={href.task(t.id)}>{t.ref} · {t.title.slice(0, 70)}</Link><div className="muted small">{t.ownerName ?? "No owner"}</div></td>
            <td className={`nw ${lateCol ? "late-text" : ""}`}>{lateCol ? `${daysBetween(t.plannedEnd!, asOf)} days late` : formatDate(t.plannedEnd)}</td>
            <td className="num">{pct(t.pctComplete)}</td><td><Lozenge s={lateCol ? "LATE" : t.status} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
