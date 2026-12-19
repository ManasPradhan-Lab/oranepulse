import { describe, expect, it } from "vitest";
import { canHandOver, countLine, handoverRights, isLeavingStatus, mayHandOverIn, namesPerson, needsReplacement, openWork, swapName } from "@/lib/handover";

describe("handover rules", () => {
  it("asks for a replacement only when moving into Resigned or Exited", () => {
    expect(needsReplacement("ACTIVE", "RESIGNED")).toBe(true);
    expect(needsReplacement("NOTICE", "EXITED")).toBe(true);
    expect(needsReplacement("RESIGNED", "EXITED")).toBe(false);
    expect(needsReplacement("ACTIVE", "NOTICE")).toBe(false);
    expect(isLeavingStatus("BENCH")).toBe(false);
  });
  it("gives all programs to Admin and Portfolio Manager, own programs to Program and Delivery Manager", () => {
    expect(handoverRights({ orgRole: "ADMIN", memberships: [] })).toEqual({ all: true, programs: [] });
    expect(handoverRights({ orgRole: "PORTFOLIO_MGR", memberships: [] }).all).toBe(true);
    const pgm = handoverRights({ orgRole: "ENGINEER", memberships: [{ programId: "A", role: "PROGRAM_MGR" }, { programId: "B", role: "DELIVERY_MGR" }, { programId: "C", role: "MODULE_LEAD" }] });
    expect(pgm).toEqual({ all: false, programs: ["A", "B"] });
    expect(mayHandOverIn(pgm, "A")).toBe(true);
    expect(mayHandOverIn(pgm, "C")).toBe(false);
    expect(mayHandOverIn(pgm, null)).toBe(false);
    expect(canHandOver(handoverRights({ orgRole: "MODULE_LEAD", memberships: [{ programId: "A", role: "MODULE_LEAD" }] }))).toBe(false);
    expect(canHandOver(handoverRights({ orgRole: "HR_HEAD", memberships: [] }))).toBe(false);
  });
  it("swaps one name in a typed owner cell", () => {
    expect(swapName("Ravi Kumar", "ravi kumar", "Anita Shah")).toBe("Anita Shah");
    expect(swapName("Umar / Ravi Kumar", "Ravi Kumar", "Anita Shah")).toBe("Umar / Anita Shah");
    expect(swapName("Anita Shah and Ravi Kumar", "Ravi Kumar", "Anita Shah")).toBe("Anita Shah");
    expect(swapName("Ravindra", "Ravi", "Anita")).toBe("Ravindra");
    expect(swapName(null, "Ravi", "Anita")).toBeNull();
    expect(namesPerson("A, Ravi & B", "ravi")).toBe(true);
    expect(namesPerson("Ravindra", "Ravi")).toBe(false);
  });
  it("counts items for the preview, program roles not counted as work", () => {
    const xs = [{ kind: "TASK" as const }, { kind: "TASK" as const }, { kind: "MODULE" as const }, { kind: "ROLE" as const }];
    expect(countLine(xs)).toBe("2 tasks, 1 module lead, 1 program role");
    expect(openWork(xs)).toBe(3);
    expect(openWork([{ kind: "ROLE" }])).toBe(0);
  });
});

import { planCloseRelease } from "@/lib/handover";
describe("closing a program", () => {
  it("releases everyone on it and benches those left with nothing", () => {
    const r = planCloseRelease([
      { resourceId: "a", name: "Asha", status: "ACTIVE", allocations: [{ programId: "P", pct: 100 }] },
      { resourceId: "b", name: "Bala", status: "ACTIVE", allocations: [{ programId: "P", pct: 50 }, { programId: "Q", pct: 50 }] },
      { resourceId: "c", name: "Chirag", status: "NOTICE", allocations: [{ programId: "P", pct: 100 }] },
      { resourceId: "d", name: "Dev", status: "ACTIVE", allocations: [{ programId: "Q", pct: 100 }] },
      { resourceId: "e", name: "Open Position", status: "ACTIVE", allocations: [{ programId: "P", pct: 100 }] },
    ], "P");
    expect(r.map((x) => [x.name, x.pct, x.otherPct, x.toBench])).toEqual([["Asha", 100, 0, true], ["Bala", 50, 50, false], ["Chirag", 100, 0, false], ["Open Position", 100, 0, false]]);
  });
});
