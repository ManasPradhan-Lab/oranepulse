// Cross-check numbers for Program Setup (Manas 19 Dec: "made like this for cross-verify" against his EEP dashboard).
// Pure: the setup grids show these next to what you type, the same way the EEP workbook computes them.
//   Module %   = duration-weighted actual and expected over its leaf tasks (src/lib/progress.ts rollup).
//   Stream %   = module % weighted by module weight (blank weights = equal split; sub-modules count inside their parent).
//   Program %  = stream % weighted by stream weight, all streams; Contribution = stream weight x stream % (they add up).
//   Milestone  = per stream row from its tasks; Combined % = stream-weighted over the streams that have that milestone.
//   RAG        = actual - expected against the program's thresholds.
import { rag, rollup, type Rag } from "./progress";

type Task = { kind: string; plannedStart: Date | null; plannedEnd: Date | null; pctComplete: number; ownerId?: string | null; ownerName?: string | null; milestoneId?: string | null; moduleId: string };
export type RStream = { id: string; weightPct: number };
export type RModule = { id: string; streamId: string; parentId: string | null; weightPct: number };
export type RMilestone = { id: string; code: string; streamId: string | null; moduleId: string | null };
export type Stat = { actual: number; expected: number; variance: number; rag: Rag; lines: number; people: number };
export type Thresholds = { green: number; amber: number };

const stat = (actual: number, expected: number, lines: number, people: number, t: Thresholds): Stat =>
  ({ actual, expected, variance: actual - expected, rag: lines ? rag(actual, expected, t.green, t.amber) : "N", lines, people });

/** Weighted mean; when no weight is set (all 0 or null) every item counts equally. */
function weighted<T>(items: T[], w: (x: T) => number, v: (x: T) => number) {
  if (!items.length) return 0;
  const tot = items.reduce((s, x) => s + (w(x) || 0), 0);
  return tot > 0 ? items.reduce((s, x) => s + (w(x) || 0) * v(x), 0) / tot : items.reduce((s, x) => s + v(x), 0) / items.length;
}

export function setupRollup(streams: RStream[], modules: RModule[], milestones: RMilestone[], tasks: Task[], asOf: Date, t: Thresholds) {
  const byModule = new Map<string, Task[]>();
  for (const x of tasks) byModule.set(x.moduleId, [...(byModule.get(x.moduleId) ?? []), x]);
  // named people: the owner, or each name in an owner cell like "Umar / Harshal"
  const people = (ts: Task[]) => new Set(ts.flatMap((x) => (x.ownerId ? [x.ownerId] : (x.ownerName ?? "").split("/").map((n) => n.trim().toLowerCase()))).filter(Boolean)).size;
  // a module's own tasks plus those of its sub-modules
  const kids = (id: string): string[] => modules.filter((m) => m.parentId === id).flatMap((m) => [m.id, ...kids(m.id)]);
  const tasksOf = (id: string) => [id, ...kids(id)].flatMap((k) => byModule.get(k) ?? []);
  const leaf = (ts: Task[]) => ts.filter((x) => x.kind !== "SECTION");

  const moduleStat = new Map<string, Stat>();
  for (const m of modules) {
    const ts = tasksOf(m.id);
    const r = rollup(ts, asOf);
    moduleStat.set(m.id, stat(r.actual, r.expected, leaf(ts).length, people(ts), t));
  }
  const streamStat = new Map<string, Stat & { contribution: number; modules: number }>();
  const totW = streams.reduce((s, x) => s + (x.weightPct || 0), 0);
  for (const s of streams) {
    const top = modules.filter((m) => m.streamId === s.id && !m.parentId).filter((m) => moduleStat.get(m.id)!.lines > 0);
    const ts = modules.filter((m) => m.streamId === s.id).flatMap((m) => byModule.get(m.id) ?? []);
    const a = weighted(top, (m) => m.weightPct, (m) => moduleStat.get(m.id)!.actual);
    const e = weighted(top, (m) => m.weightPct, (m) => moduleStat.get(m.id)!.expected);
    const share = totW > 0 ? (s.weightPct || 0) / totW : 1 / streams.length;
    streamStat.set(s.id, { ...stat(a, e, leaf(ts).length, people(ts), t), contribution: share * a, modules: modules.filter((m) => m.streamId === s.id).length });
  }
  // every stream counts by its weight (a stream with no plan yet adds 0%), so the total = the sum of the contributions
  const pa = weighted(streams, (s) => s.weightPct, (s) => streamStat.get(s.id)!.actual);
  const pe = weighted(streams, (s) => s.weightPct, (s) => streamStat.get(s.id)!.expected);
  const program = stat(pa, pe, leaf(tasks).length, people(tasks), t);

  const msStat = new Map<string, Stat>();
  for (const ms of milestones) {
    const ts = tasks.filter((x) => x.milestoneId === ms.id);
    const r = rollup(ts, asOf);
    msStat.set(ms.id, stat(r.actual, r.expected, leaf(ts).length, people(ts), t));
  }
  // Combined % per milestone code across the streams that carry it (his "Combined %" column)
  const combined = new Map<string, Stat>();
  for (const code of new Set(milestones.map((m) => m.code))) {
    const rows = milestones.filter((m) => m.code === code && msStat.get(m.id)!.lines > 0);
    const w = (m: RMilestone) => streams.find((s) => s.id === m.streamId)?.weightPct ?? 0;
    const a = weighted(rows, w, (m) => msStat.get(m.id)!.actual), e = weighted(rows, w, (m) => msStat.get(m.id)!.expected);
    combined.set(code, stat(a, e, rows.reduce((s, m) => s + msStat.get(m.id)!.lines, 0), 0, t));
  }
  return { program, streams: streamStat, modules: moduleStat, milestones: msStat, combined };
}
