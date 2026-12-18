import { describe, expect, it } from "vitest";
import { defaultLimits, afterAcceptance, afterCustomerApproval, crActions, crTotals, customerApprover, internalApprover, meets } from "@/server/ams/change-board";

const INR = defaultLimits("INR");

describe("Change Board", () => {
  const eff = [{ hours: 40, costRate: 2000, billRate: 4000 }, { hours: 20, costRate: 3000, billRate: 5000 }];
  it("prices T&M from the rate card and fixed price as given", () => {
    expect(crTotals(eff, "TM", null, "BILLABLE")).toEqual({ hours: 60, cost: 140000, price: 260000, margin: 46 });
    expect(crTotals(eff, "FIXED", 150000, "BILLABLE").margin).toBe(7);
    expect(crTotals(eff, "TM", null, "GOODWILL").price).toBe(0);
  });
  it("routes internal approval by price and margin", () => {
    expect(internalApprover(400000, 40, INR)).toBe("DELIVERY_MGR");
    expect(internalApprover(2000000, 40, INR)).toBe("PROGRAM_MGR");
    expect(internalApprover(3000000, 40, INR)).toBe("PORTFOLIO_MGR");
    expect(internalApprover(100000, 15, INR)).toBe("PORTFOLIO_MGR"); // below the 20% floor
  });
  it("routes customer approval by price", () => {
    expect(customerApprover(900000, INR)).toBe("CUST_PM");
    expect(customerApprover(1100000, INR)).toBe("CUST_SPONSOR");
  });
  it("higher roles can approve, the other side cannot", () => {
    expect(meets("PROGRAM_MGR", "DELIVERY_MGR")).toBe(true);
    expect(meets("DELIVERY_MGR", "PROGRAM_MGR")).toBe(false);
    expect(meets("CUST_SPONSOR", "CUST_PM")).toBe(true);
    expect(meets("CUST_PM", "DELIVERY_MGR")).toBe(false);
    expect(meets("ADMIN", "PORTFOLIO_MGR")).toBe(true);
  });
  it("uses the program's own limits when set", () => {
    const own = { dm: 1000, pgm: 5000, cpm: 2000, marginFloor: 30 };
    expect(internalApprover(3000, 40, own)).toBe("PROGRAM_MGR");
    expect(internalApprover(500, 25, own)).toBe("PORTFOLIO_MGR"); // below this program's 30% floor
    expect(customerApprover(2500, own)).toBe("CUST_SPONSOR");
    expect(defaultLimits("XYZ")).toEqual({ ...defaultLimits("USD") });
  });
  it("skips the contract update for non-billable CRs", () => {
    expect(afterCustomerApproval("BILLABLE")).toBe("CONTRACT_UPDATE");
    expect(afterCustomerApproval("RESERVED_HOURS")).toBe("IN_DELIVERY");
    expect(afterAcceptance("BILLABLE")).toBe("INVOICED");
    expect(afterAcceptance("GOODWILL")).toBe("CLOSED");
  });
  it("gives each role the right buttons", () => {
    const cr = { stage: "INTERNAL_APPROVAL", billing: "BILLABLE", price: 2000000, margin: 40, limits: INR, estimated: true };
    expect(crActions(cr, "DELIVERY_MGR").actions).toEqual([]);
    expect(crActions(cr, "PROGRAM_MGR").actions[0].to).toBe("CUSTOMER_APPROVAL");
    const ca = { ...cr, stage: "CUSTOMER_APPROVAL" };
    expect(crActions(ca, "CUST_SPONSOR").actions[0].to).toBe("CONTRACT_UPDATE");
    expect(crActions(ca, "CUST_PM").actions).toEqual([]); // above the CPM limit
    expect(crActions(ca, "PROGRAM_MGR").actions[0].label).toMatch(/Record Customer Approval/);
    expect(crActions({ ...cr, stage: "CONTRACT_UPDATE" }, "PROGRAM_MGR").actions[0].kind).toBe("CHANGE_ORDER");
    expect(crActions({ ...cr, stage: "DRAFT" }, "ENGINEER").actions).toEqual([]);
    expect(crActions({ ...cr, stage: "DRAFT" }, "CUST_PM").notes[0]).toMatch(/estimating/);
  });
});
