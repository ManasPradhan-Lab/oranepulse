import { describe, expect, it } from "vitest";
import { cloneId, cloneRef, cloneViewConfig, moveDate, parentsFirst, parseCloneOptions, shiftDays, CLONE_DEFAULTS } from "../src/lib/clone";
import { canCloneProgram } from "../src/lib/permissions";

describe("program clone", () => {
  it("only Admin can clone", () => {
    expect(canCloneProgram("ADMIN")).toBe(true);
    for (const r of ["CEO", "PORTFOLIO_MGR", "PROGRAM_MGR", "ENGINEER"] as const) expect(canCloneProgram(r)).toBe(false);
  });
  it("moves ids and refs to the new program", () => {
    expect(cloneId("PG-EEP", "PG-EEP2", "PG-EEP.MOD-MM")).toBe("PG-EEP2.MOD-MM");
    expect(cloneId("PG-EEP", "PG-EEP2", "PG-EEPX.T-1")).toBe("PG-EEP2.PG-EEPX.T-1");
    expect(cloneId("PG-EEP", "PG-EEP2", "cm123")).toBe("PG-EEP2.cm123");
    expect(cloneRef(2001, 2003, "2001-TSK-0042")).toBe("2003-TSK-0042");
    expect(cloneRef(2001, 2003, "2001-MS-SAP-M1")).toBe("2003-MS-SAP-M1");
    expect(cloneRef(2001, 2003, "3001-TSK-0001")).toBeNull();
    expect(cloneRef(2001, 2003, null)).toBeNull();
  });
  it("shifts, keeps or clears dates", () => {
    const a = new Date("2026-01-01T00:00:00Z"), b = new Date("2027-01-11T00:00:00Z");
    const days = shiftDays(a, b);
    expect(days).toBe(375);
    expect(moveDate(new Date("2026-02-01T00:00:00Z"), "shift", days)?.toISOString()).toBe("2027-02-11T00:00:00.000Z");
    expect(moveDate(a, "keep", days)).toBe(a);
    expect(moveDate(a, "clear", days)).toBeNull();
    expect(shiftDays(null, b)).toBe(0);
    expect(moveDate(null, "shift", 5)).toBeNull();
  });
  it("orders parents before children", () => {
    const t = [{ id: "c", parentId: "b" }, { id: "b", parentId: "a" }, { id: "a", parentId: null }, { id: "x", parentId: "gone" }];
    expect(parentsFirst(t).map((l) => l.map((x) => x.id))).toEqual([["a", "x"], ["b"], ["c"]]);
  });
  it("reads the form options; assignees need the team", () => {
    const f = (o: Record<string, string>) => parseCloneOptions((k) => o[k] ?? null);
    expect(f({ tasks: "on", resetProgress: "on", team: "on", assignees: "on", dates: "shift" })).toEqual(CLONE_DEFAULTS);
    expect(f({ assignees: "on", dates: "bad" })).toEqual({ tasks: false, dates: "shift", resetProgress: false, team: false, assignees: false });
    expect(f({ dates: "clear" }).dates).toBe("clear");
  });
  it("moves saved view filters", () => {
    expect(cloneViewConfig("PG-A", "PG-B", { moduleId: "PG-A.MOD-MM", q: "x" })).toEqual({ moduleId: "PG-B.MOD-MM", q: "x" });
  });
});
