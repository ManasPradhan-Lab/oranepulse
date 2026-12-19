import { describe, expect, it } from "vitest";
import { canEditLists, canEditOrgMasters, canViewMasters, cleanLabel, initialValues, listProblems, masterList, MASTER_LISTS, newMasterId, parsePaste, withCurrent } from "@/lib/masters";

const loc = masterList("location")!;
const cur = masterList("currency")!;
const ts = masterList("tsCategory")!;

describe("masters registry", () => {
  it("has unique keys and every list says where it is used", () => {
    expect(new Set(MASTER_LISTS.map((l) => l.key)).size).toBe(MASTER_LISTS.length);
    for (const l of MASTER_LISTS) {
      expect(l.usedIn.length).toBeGreaterThan(0);
      for (const x of l.locked ?? []) expect(l.defaults).toContain(x);
    }
  });
  it("keeps the values the code depends on locked", () => {
    expect(ts.locked).toContain("Internal (Non-Billable)");
    expect(masterList("buildStatus")!.locked).toContain("Delivered");
  });
});

describe("cleanLabel and parsePaste", () => {
  it("squeezes spaces and uppercases codes", () => {
    expect(cleanLabel(loc, "  Client   Site ")).toBe("Client Site");
    expect(cleanLabel(cur, " inr ")).toBe("INR");
    expect(cleanLabel(cur, "rupee")).toBe("RUP");
  });
  it("takes the first column of an Excel paste, drops blanks and duplicates", () => {
    expect(parsePaste("Pune\tIndia\r\n\nMumbai\npune\n  Addis   Ababa \n")).toEqual(["Pune", "Mumbai", "Addis Ababa"]);
  });
});

describe("initialValues", () => {
  it("starts with built-in values, then adds values already on records", () => {
    expect(initialValues(loc, ["Remote", "Addis Ababa", "office"])).toEqual(["Office", "Client Site", "Remote", "Addis Ababa"]);
  });
});

describe("listProblems", () => {
  const rows = (labels: string[]) => labels.map((l) => ({ id: "x", label: l, active: true, orig: l }));
  it("accepts a clean list", () => {
    expect(listProblems(loc, rows(["Office", "Pune"]))).toEqual([]);
  });
  it("flags blanks and duplicates in any case", () => {
    const p = listProblems(loc, [...rows(["Office"]), { id: "new", label: "office ", active: true }, { id: "new", label: " ", active: true }]);
    expect(p.map((x) => x.row)).toEqual([1, 2]);
  });
  it("refuses to rename or drop a locked value", () => {
    const base = rows(ts.defaults);
    const renamed = base.map((r) => (r.label === "Internal (Non-Billable)" ? { ...r, label: "Internal" } : r));
    expect(listProblems(ts, renamed).some((x) => x.message.includes("can't be renamed"))).toBe(true);
    expect(listProblems(ts, base.filter((r) => r.label !== "Internal (Non-Billable)")).some((x) => x.message.includes("can't be removed"))).toBe(true);
  });
  it("wants 3-letter currency codes", () => {
    expect(listProblems(cur, rows(["USD", "US"]))[0].row).toBe(1);
  });
});

describe("helpers", () => {
  it("keeps a retired current value in a dropdown", () => {
    expect(withCurrent(["A", "B"], "Z")).toEqual(["A", "B", "Z"]);
    expect(withCurrent(["A", "B"], "A")).toEqual(["A", "B"]);
    expect(withCurrent(["A"], null)).toEqual(["A"]);
  });
  it("makes readable unique ids", () => {
    expect(newMasterId("PF", "Energy & Utilities", new Set())).toBe("PF-ENERGY-UTILITIES");
    expect(newMasterId("CU", "Zenith", new Set(["CU-ZENITH"]))).toBe("CU-ZENITH-2");
  });
  it("lets Admin edit lists, and Admin or Portfolio Manager edit portfolios and customers", () => {
    expect(canEditLists("ADMIN")).toBe(true);
    expect(canEditLists("PORTFOLIO_MGR")).toBe(false);
    expect(canEditOrgMasters("PORTFOLIO_MGR")).toBe(true);
    expect(canViewMasters("CFO")).toBe(true);
    expect(canViewMasters("ENGINEER")).toBe(false);
  });
});
