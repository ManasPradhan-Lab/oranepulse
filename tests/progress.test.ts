import { describe, expect, it } from "vitest";
import { rag, rollup } from "@/lib/progress";

const day = (s: string) => new Date(s + "T00:00:00Z");
describe("progress and RAG", () => {
  it("RAG = actual - expected; -5 pts green, -15 amber", () => {
    expect(rag(0.45, 0.67)).toBe("R");
    expect(rag(0.6, 0.67)).toBe("A");
    expect(rag(0.65, 0.67)).toBe("G");
    expect(rag(0, 0)).toBe("N");
  });
  it("rolls up leaf tasks weighted by duration, skipping sections", () => {
    const r = rollup([
      { kind: "SECTION", plannedStart: null, plannedEnd: null, pctComplete: 0 },
      { kind: "TASK", plannedStart: day("2026-12-01"), plannedEnd: day("2026-12-11"), pctComplete: 1 },
      { kind: "TASK", plannedStart: day("2026-12-11"), plannedEnd: day("2026-12-21"), pctComplete: 0 },
    ], day("2026-12-16"));
    expect(r.count).toBe(2);
    expect(r.done).toBe(1);
    expect(r.actual).toBeCloseTo(0.5);
    expect(r.expected).toBeCloseTo(0.75);
  });
});
