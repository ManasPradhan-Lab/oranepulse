import { describe, expect, it } from "vitest";
import { planBulk, type BulkPerson } from "@/lib/bulk";

const P = (o: Partial<BulkPerson>): BulkPerson => ({
  id: "R1", name: "Asha", designation: "FICO Consultant", resourceType: "Regular", contractorCompany: null, location: "Office",
  managerId: null, status: "ACTIVE", attendanceApplicable: true, allocations: [], canEdit: true, ...o,
});
const rights = { manager: true, status: true, allocPrograms: ["A", "B"] };
const labels = { users: { u1: "Manas" }, programs: { A: "EEP", B: "FMCG" }, modules: { m1: "FIN" } };

describe("bulk update plan", () => {
  it("changes only what differs and lists it", () => {
    const [p] = planBulk([P({})], { designation: "Senior Consultant", location: "Office", managerId: "u1" }, rights, labels);
    expect(p.error).toBeUndefined();
    expect(p.data).toEqual({ designation: "Senior Consultant", managerId: "u1" });
    expect(p.changes.map((c) => c.to)).toEqual(["Senior Consultant", "Manas"]);
  });
  it("skips people the user can't edit, and contractors without a company", () => {
    expect(planBulk([P({ canEdit: false })], { location: "Remote" }, rights, labels)[0].error).toMatch(/can't edit/);
    expect(planBulk([P({})], { resourceType: "Contractor" }, rights, labels)[0].error).toMatch(/Contractor Company/);
    const ok = planBulk([P({})], { resourceType: "Contractor", contractorCompany: "Dyotis" }, rights, labels)[0];
    expect(ok.data.contractorCompany).toBe("Dyotis");
  });
  it("keeps the 100% cap per person and needs a % for a new program", () => {
    const busy = P({ allocations: [{ programId: "A", pct: 80, moduleId: null, projectRole: null }] });
    expect(planBulk([busy], { alloc: { programId: "B", pct: 30 } }, rights, labels)[0].error).toMatch(/at most 20%/);
    expect(planBulk([busy], { alloc: { programId: "B" } }, rights, labels)[0].error).toMatch(/give an Allocation %/);
    const role = planBulk([busy], { alloc: { programId: "A", projectRole: "Engineer", moduleId: "m1" } }, rights, labels)[0];
    expect(role.alloc).toEqual({ programId: "A", pct: 80, moduleId: "m1", projectRole: "Engineer", isNew: false });
    expect(planBulk([busy], { alloc: { programId: "C", pct: 10 } }, rights, labels)[0].error).toMatch(/your programs/);
  });
});
