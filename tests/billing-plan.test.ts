import { describe, expect, it } from "vitest";
import { milestoneShares, planBilling, type PlanMilestone } from "@/lib/billingPlan";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const ms = (code: string, due: string | null, value: number | null = null, weightPct: number | null = null): PlanMilestone => ({ id: code, code, name: `Milestone ${code}`, due: due ? d(due) : null, value, weightPct });
const base = { contractValue: 1_000_000, start: d("2027-01-01"), end: d("2027-06-30"), milestones: [] as PlanMilestone[], termsDays: 0 };

describe("milestone shares", () => {
  it("splits evenly when nothing is set", () => {
    expect(milestoneShares([ms("M1", null), ms("M2", null), ms("M3", null), ms("M4", null)], 1000)).toEqual([250, 250, 250, 250]);
  });
  it("uses values first and weights for the rest", () => {
    expect(milestoneShares([ms("M1", null, 400), ms("M2", null, null, 50), ms("M3", null)], 1000)).toEqual([400, 300, 300]);
  });
  it("scales explicit weights to the remainder", () => {
    expect(milestoneShares([ms("M1", null, null, 20), ms("M2", null, null, 20)], 1000)).toEqual([500, 500]);
  });
});

describe("billing plan", () => {
  it("milestone-wise: one payment per milestone, due after the payment terms", () => {
    const p = planBilling({ ...base, model: "MILESTONE", termsDays: 30, milestones: [ms("M1", "2027-02-28", null, 30), ms("M2", "2027-05-31", null, 70)] });
    expect(p.lines.map((l) => [l.label.split(" ·")[0], iso(l.due), l.amount])).toEqual([["M1", "2027-03-30", 300000], ["M2", "2027-06-30", 700000]]);
    expect(p.total).toBe(1_000_000);
  });
  it("milestone-wise with advance and retention still adds up to the contract", () => {
    const p = planBilling({ ...base, model: "MILESTONE", advancePct: 10, retentionPct: 5, milestones: [ms("M1", "2027-02-28"), ms("M2", "2027-05-31"), ms("M3", "2027-06-15")] });
    expect(p.lines[0]).toMatchObject({ kind: "ADVANCE", amount: 100000 });
    expect(p.lines.at(-1)).toMatchObject({ kind: "RETENTION", amount: 45000 });
    expect(iso(p.lines.at(-1)!.due)).toBe("2027-06-30");
    expect(p.total).toBe(1_000_000);
  });
  it("warns when milestone values do not match the contract value", () => {
    const p = planBilling({ ...base, model: "MILESTONE", milestones: [ms("M1", "2027-02-28", 300000), ms("M2", "2027-05-31", 300000)] });
    expect(p.warnings[0]).toMatch(/not the contract value/);
    expect(p.total).toBe(600000);
  });
  it("uses the program end for a milestone without a due date", () => {
    const p = planBilling({ ...base, model: "MILESTONE", milestones: [ms("M1", null)] });
    expect(iso(p.lines[0].due)).toBe("2027-06-30");
    expect(p.warnings.some((w) => w.includes("No due date"))).toBe(true);
  });
  it("one-time: the whole value once, at the end by default, ignoring advance and retention", () => {
    const p = planBilling({ ...base, model: "ONE_TIME", advancePct: 20, retentionPct: 10 });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0]).toMatchObject({ amount: 1_000_000, kind: "ONE_TIME" });
    expect(iso(p.lines[0].due)).toBe("2027-06-30");
    expect(iso(planBilling({ ...base, model: "ONE_TIME", oneTimeOn: "START" }).lines[0].due)).toBe("2027-01-01");
    expect(iso(planBilling({ ...base, model: "ONE_TIME", oneTimeOn: "DATE", oneTimeDate: d("2027-03-15") }).lines[0].due)).toBe("2027-03-15");
    expect(planBilling({ ...base, model: "ONE_TIME", oneTimeOn: "DATE" }).lines).toHaveLength(0);
  });
  it("monthly: equal instalments at each month end, cents absorbed", () => {
    const p = planBilling({ ...base, contractValue: 100, model: "MONTHLY", start: d("2027-01-15"), end: d("2027-03-10") });
    expect(p.lines.map((l) => iso(l.due))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(p.total).toBe(100);
  });
  it("time and material and custom make no schedule", () => {
    expect(planBilling({ ...base, model: "TM" }).lines).toHaveLength(0);
    expect(planBilling({ ...base, model: "CUSTOM" }).lines).toHaveLength(0);
  });
  it("needs a contract value", () => {
    expect(planBilling({ ...base, contractValue: null, model: "ONE_TIME" }).warnings[0]).toMatch(/contract value/);
  });
});

describe("already billed milestones", () => {
  it("are not billed again and say so", () => {
    const p = planBilling({ ...base, model: "MILESTONE", milestones: [ms("M1", "2027-02-28"), ms("M2", "2027-05-31")], billedMilestoneIds: ["M1"] });
    expect(p.lines.map((l) => l.milestoneId)).toEqual(["M2"]);
    expect(p.warnings[0]).toMatch(/already invoiced/);
  });
});
