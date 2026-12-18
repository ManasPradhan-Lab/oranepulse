import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, canSeeVault, canWriteDoc, deliveryRights } from "../src/server/delivery/rights";

describe("delivery rights", () => {
  it("lets internal approvers edit Gaps but customers only sign off", () => {
    expect(deliveryRights("PROGRAM_MGR").req).toEqual({ view: true, edit: true, approve: true });
    expect(deliveryRights("CUST_SPONSOR").req).toEqual({ view: true, edit: false, approve: true });
    expect(deliveryRights("ENGINEER").req.approve).toBe(false);
  });
  it("hides risks from customers", () => {
    expect(deliveryRights("CUST_PM").risk.view).toBe(false);
    expect(deliveryRights("MODULE_LEAD").risk.edit).toBe(true);
  });
  it("lets the CPM record decisions and dependencies", () => {
    expect(deliveryRights("CUST_PM").decision.edit).toBe(true);
    expect(deliveryRights("CUST_PM").dep.edit).toBe(true);
    expect(deliveryRights("CUST_PM").dep.matrix).toBe(false);
  });
  it("keeps the financial vault to money roles", () => {
    expect(canSeeVault(deliveryRights("PROGRAM_MGR"), "FINANCIAL")).toBe(true);
    expect(canSeeVault(deliveryRights("DELIVERY_MGR"), "FINANCIAL")).toBe(false);
    expect(canSeeVault(deliveryRights("CUST_SPONSOR"), "FINANCIAL")).toBe(false);
    expect(canWriteDoc(deliveryRights("CFO"), "FINANCIAL", true)).toBe(false);
  });
  it("lets own-only roles change only their own documents", () => {
    const c = deliveryRights("CONTRACTOR");
    expect(canWriteDoc(c, "PROJECT", true)).toBe(true);
    expect(canWriteDoc(c, "PROJECT", false)).toBe(false);
  });
  it("follows the program settings", () => {
    const off = { ...DEFAULT_SETTINGS, approversEditGaps: false, customersSeeRisks: true };
    expect(deliveryRights("PROGRAM_MGR", off).req.edit).toBe(false);
    expect(deliveryRights("MODULE_LEAD", off).req.edit).toBe(true);
    expect(deliveryRights("CUST_PM", off).risk).toEqual({ view: true, edit: false });
    expect(deliveryRights("PROGRAM_MGR").manage).toBe(true);
    expect(deliveryRights("MODULE_LEAD").manage).toBe(false);
  });
});
