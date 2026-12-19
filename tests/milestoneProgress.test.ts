import { describe, it, expect } from "vitest";
import { milestoneProgress, milestoneRag, expectedByDates } from "../src/lib/milestoneProgress";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const task = (pct: number) => ({ kind: "TASK", plannedStart: d("2027-01-01"), plannedEnd: d("2027-01-31"), pctComplete: pct });

describe("milestone progress", () => {
  it("rolls up tasks when nothing is typed", () => {
    const r = milestoneProgress({ due: d("2027-02-01"), manualPct: null, tasks: [task(0.5)] }, d("2027-01-16"));
    expect(r.source).toBe("TASKS");
    expect(r.actual).toBe(0.5);
  });
  it("typed % wins by default, even with tasks", () => {
    const r = milestoneProgress({ due: d("2027-02-01"), manualPct: 0.8, tasks: [task(0.5)] }, d("2027-01-16"));
    expect(r.source).toBe("MANUAL");
    expect(r.actual).toBe(0.8);
  });
  it("TASKS mode uses the typed % only when there are no tasks", () => {
    expect(milestoneProgress({ due: d("2027-02-01"), manualPct: 0.8, tasks: [task(0.5)] }, d("2027-01-16"), "TASKS").actual).toBe(0.5);
    expect(milestoneProgress({ due: d("2027-02-01"), manualPct: 0.8, tasks: [] }, d("2027-01-16"), "TASKS").source).toBe("MANUAL");
  });
  it("no tasks: expected runs from start to due, and RAG follows", () => {
    expect(expectedByDates(d("2027-01-01"), d("2027-01-11"), d("2027-01-06"))).toBeCloseTo(0.5);
    const r = milestoneProgress({ start: d("2027-01-01"), due: d("2027-01-11"), manualPct: 0.2, tasks: [] }, d("2027-01-06"));
    expect(milestoneRag(r)).toBe("R");
    expect(milestoneRag(milestoneProgress({ due: d("2027-01-11"), manualPct: null, tasks: [] }, d("2027-01-06")))).toBe("N");
  });
});
