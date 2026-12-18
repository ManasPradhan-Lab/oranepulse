// Progress and RAG, same rules as the EEP workbook: RAG = actual% - expected%; >= -5 green, >= -15 amber, else red.
export type Rag = "G" | "A" | "R" | "N";
type T = { kind: string; plannedStart: Date | null; plannedEnd: Date | null; pctComplete: number; effortDays?: number | null };

export function expectedPct(t: T, asOf: Date) {
  if (!t.plannedStart || !t.plannedEnd) return 0;
  const a = t.plannedStart.getTime(), b = t.plannedEnd.getTime(), n = asOf.getTime();
  if (n <= a) return 0;
  if (n >= b) return 1;
  return (n - a) / (b - a);
}

/** Duration-weighted actual and expected % over leaf tasks. */
export function rollup(tasks: T[], asOf: Date) {
  let w = 0, act = 0, exp = 0, done = 0, late = 0, count = 0;
  for (const t of tasks) {
    if (t.kind === "SECTION") continue;
    count++;
    const dur = t.plannedStart && t.plannedEnd ? Math.max(1, (t.plannedEnd.getTime() - t.plannedStart.getTime()) / 864e5) : 1;
    const e = expectedPct(t, asOf);
    w += dur; act += dur * t.pctComplete; exp += dur * e;
    if (t.pctComplete >= 1) done++;
    else if (t.plannedEnd && t.plannedEnd < asOf) late++;
  }
  return { actual: w ? act / w : 0, expected: w ? exp / w : 0, count, done, late };
}

export function rag(actual: number, expected: number, green = -0.05, amber = -0.15): Rag {
  if (expected === 0 && actual === 0) return "N";
  const v = actual - expected;
  return v >= green ? "G" : v >= amber ? "A" : "R";
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;
