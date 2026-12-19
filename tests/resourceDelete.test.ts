import { describe, expect, it } from "vitest";
import { activeAllocations, isActiveAllocation, resourceDeleteBlock } from "@/lib/resourceDelete";

const base = { actorIsAdmin: true, selfDelete: false, lastAdmin: false, activeCount: 0, confirmedAllocations: false };

describe("resource delete rules", () => {
  it("counts only allocations above 0% on open programs as active", () => {
    expect(isActiveAllocation({ pct: 50, program: { code: "2001" } })).toBe(true);
    expect(isActiveAllocation({ pct: 0, program: { code: "2001" } })).toBe(false);
    expect(isActiveAllocation({ pct: 50, program: { code: "2002", closedAt: new Date() } })).toBe(false);
    expect(activeAllocations([{ pct: 50, program: { code: "A" } }, { pct: 0, program: { code: "B" } }]).map((a) => a.program.code)).toEqual(["A"]);
  });
  it("deletes straight away with no active allocation", () => {
    expect(resourceDeleteBlock(base)).toBeNull();
  });
  it("asks to confirm when active allocations exist, then allows it", () => {
    expect(resourceDeleteBlock({ ...base, activeCount: 2 })?.needAllocationConfirm).toBe(true);
    expect(resourceDeleteBlock({ ...base, activeCount: 2, confirmedAllocations: true })).toBeNull();
  });
  it("is Admin only and never removes yourself or the last Admin", () => {
    expect(resourceDeleteBlock({ ...base, actorIsAdmin: false })?.message).toMatch(/Only Admin/);
    expect(resourceDeleteBlock({ ...base, selfDelete: true })?.message).toMatch(/your own/);
    expect(resourceDeleteBlock({ ...base, lastAdmin: true })?.message).toMatch(/last active Admin/);
  });
});
