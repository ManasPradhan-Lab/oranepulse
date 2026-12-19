import { describe, expect, it } from "vitest";
import { allocSummary, combine, rollUp, taskParts, withSubModules, type RTask } from "@/lib/rollup";

const d = (s: string) => new Date(s + "T00:00:00Z");
let n = 0;
const T = (people: string[], o: Partial<RTask> = {}): RTask => ({
  id: `t${++n}`, status: "COMPLETE", plannedEnd: d("2026-12-10"), actualEnd: d("2026-12-09"), effortDays: null, people, ...o,
});
const late = { actualEnd: d("2026-12-12") };
const open = { status: "IN_PROGRESS", actualEnd: null };

// 10 tasks across 3 engineers: A has 6 (all on time), B has 3 (1 late, 1 open), C has 1 (late).
const tasks = [
  ...Array.from({ length: 6 }, () => T(["A"])),
  T(["B"]), T(["B"], late), T(["B"], open),
  T(["C"], late),
];
const disc = new Map<string, number | null>([["A", 90], ["B", 70], ["C", null]]);

describe("team roll-up", () => {
  it("pools all the engineers' tasks for the lead (each task counts once)", () => {
    const r = rollUp("TASKS", tasks, new Map(), disc);
    expect(r.due).toBe(10);
    expect(r.done).toBe(9);
    expect(r.onTime).toBeCloseTo(7 / 9);
    expect(r.throughput).toBeCloseTo(9 / 10);
    expect(r.members.map((m) => [m.userId, m.due])).toEqual([["A", 6], ["B", 3], ["C", 1]]);
    expect(r.discipline).toBe(80); // average of the people who have a score
  });
  it("averages people instead when the setting says each person counts once", () => {
    const r = rollUp("PEOPLE", tasks, new Map(), disc);
    // on time: A 1, B 1/2, C 0 -> 0.5; the pooled figure is 7/9
    expect(r.onTime).toBeCloseTo(0.5);
    expect(r.productivity!).toBeLessThan(rollUp("TASKS", tasks, new Map(), disc).productivity!);
  });
  it("counts a shared task for every assignee", () => {
    const r = rollUp("TASKS", [T(["A", "B"])], new Map(), new Map());
    expect(r.due).toBe(1);
    expect(r.members.map((m) => m.due)).toEqual([1, 1]);
  });
  it("uses booked hours for effort accuracy", () => {
    const t = T(["A"], { effortDays: 1 });
    expect(taskParts([t], new Map([[t.id, 6]])).effortAccuracy).toBeCloseTo(0.75);
  });
  it("sums the team allocation", () => {
    expect(allocSummary([100, 50, 50, 0])).toEqual({ headcount: 3, fte: 2, avgPct: 67 });
    expect(allocSummary([])).toEqual({ headcount: 0, fte: 0, avgPct: null });
  });
  it("weights several teams by tasks due", () => {
    expect(combine([{ due: 9, done: 9, productivity: 90, discipline: null }, { due: 1, done: 0, productivity: 50, discipline: 60 }]))
      .toEqual({ due: 10, done: 9, productivity: 86, discipline: 60 });
  });
  it("takes in sub-modules at any depth", () => {
    const mods = [{ id: "FIN", parentId: null }, { id: "AP", parentId: "FIN" }, { id: "AP1", parentId: "AP" }, { id: "HR", parentId: null }];
    expect(withSubModules(["FIN"], mods).sort()).toEqual(["AP", "AP1", "FIN"]);
  });
});
