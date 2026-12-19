// Milestone progress: the task roll-up, or a % typed by hand (Manas, 19 Dec: an in-progress program with few or no
// tasks still needs milestone progress). Which wins is the per-program setting milestone.progressSource.
import { rollup, type Rag, rag } from "./progress";

type T = Parameters<typeof rollup>[0][number];
export type MsSource = "MANUAL" | "TASKS";
type M = { start?: Date | null; due: Date | null; manualPct: number | null; tasks: T[] };

/** Expected % of a milestone with no tasks to roll up: straight line from start (or the program start) to due. */
export function expectedByDates(start: Date | null | undefined, due: Date | null, asOf: Date) {
  if (!due) return 0;
  if (asOf >= due) return 1;
  if (!start || start >= due || asOf <= start) return 0;
  return (asOf.getTime() - start.getTime()) / (due.getTime() - start.getTime());
}

export function milestoneProgress(m: M, asOf: Date, mode: string = "MANUAL", programStart?: Date | null) {
  const r = rollup(m.tasks, asOf);
  const useManual = m.manualPct != null && (mode !== "TASKS" || r.count === 0);
  if (!useManual) return { ...r, source: (r.count ? "TASKS" : null) as MsSource | null };
  const expected = r.count ? r.expected : expectedByDates(m.start ?? programStart, m.due, asOf);
  return { ...r, actual: m.manualPct!, expected, source: "MANUAL" as MsSource };
}

/** RAG of a milestone; grey when there is nothing to measure yet. */
export function milestoneRag(p: ReturnType<typeof milestoneProgress>, green?: number, amber?: number): Rag {
  return p.source ? rag(p.actual, p.expected, green, amber) : "N";
}
