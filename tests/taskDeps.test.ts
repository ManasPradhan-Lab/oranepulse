import { describe, expect, it } from "vitest";
import { autoCompleteChain, wouldCycle } from "@/lib/taskDeps-pure";

describe("wouldCycle", () => {
  const edges = [{ taskId: "B", blockerId: "A" }, { taskId: "C", blockerId: "B" }];
  it("refuses a task waiting on itself", () => expect(wouldCycle([], "A", "A")).toBe(true));
  it("refuses a loop through a chain", () => expect(wouldCycle(edges, "A", "C")).toBe(true));
  it("allows a new branch", () => expect(wouldCycle(edges, "D", "C")).toBe(false));
  it("allows a second blocker that is not downstream", () => expect(wouldCycle(edges, "C", "A")).toBe(false));
});

describe("autoCompleteChain", () => {
  const status = new Map([["A", false], ["B", false], ["C", false], ["D", false], ["E", true]]);
  const isComplete = (id: string) => !!status.get(id);
  it("completes a chain of auto dependencies", () => {
    const edges = [{ taskId: "B", blockerId: "A", autoComplete: true }, { taskId: "C", blockerId: "B", autoComplete: true }];
    expect(autoCompleteChain(["A"], edges, isComplete)).toEqual([{ taskId: "B", because: "A" }, { taskId: "C", because: "B" }]);
  });
  it("waits for every blocker", () => {
    const edges = [{ taskId: "C", blockerId: "A", autoComplete: true }, { taskId: "C", blockerId: "D", autoComplete: true }];
    expect(autoCompleteChain(["A"], edges, isComplete)).toEqual([]);
    expect(autoCompleteChain(["A", "D"], edges, isComplete)).toEqual([{ taskId: "C", because: "A" }]);
  });
  it("counts blockers that were already complete", () => {
    const edges = [{ taskId: "C", blockerId: "A", autoComplete: true }, { taskId: "C", blockerId: "E" }];
    expect(autoCompleteChain(["A"], edges, isComplete)).toEqual([{ taskId: "C", because: "A" }]);
  });
  it("leaves manual dependencies alone", () => {
    expect(autoCompleteChain(["A"], [{ taskId: "B", blockerId: "A" }], isComplete)).toEqual([]);
  });
  it("holds a task with an open customer dependency", () => {
    const edges = [{ taskId: "B", blockerId: "A", autoComplete: true }];
    expect(autoCompleteChain(["A"], edges, isComplete, (id) => id === "B")).toEqual([]);
  });
});

import { splitOwners } from "@/lib/assignees";
describe("splitOwners", () => {
  it("splits the ways people write several owners", () => {
    expect(splitOwners("Umar / Sugandha")).toEqual(["Umar", "Sugandha"]);
    expect(splitOwners("A, B & C")).toEqual(["A", "B", "C"]);
    expect(splitOwners("Harshal and Ishaan")).toEqual(["Harshal", "Ishaan"]);
    expect(splitOwners("Gaurav / Shubham(Orane)")).toEqual(["Gaurav", "Shubham(Orane)"]);
    expect(splitOwners("Umar/umar")).toEqual(["Umar"]);
    expect(splitOwners(null)).toEqual([]);
  });
});
