import { describe, expect, it } from "vitest";
import { accessScope, canApprove, canEdit, canEditItem, canGrant, canOpenProgram, canSeeMoney, canView, programScope, roleIn } from "@/lib/permissions";
import { navFor } from "@/modules/registry";

describe("permission matrix", () => {
  it("money only for CEO, CFO, Admin, Portfolio and Program Manager", () => {
    expect(["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR"].every((r) => canSeeMoney(r as never))).toBe(true);
    expect(canSeeMoney("DELIVERY_MGR")).toBe(false);
    expect(canView("DELIVERY_MGR", "PNL")).toBe(false);
    expect(canView("ENGINEER", "FINANCIAL_VAULT")).toBe(false);
    expect(canView("CUST_PM", "PNL")).toBe(false);
  });
  it("CFO sees finance read-only and cannot edit tasks", () => {
    expect(canView("CFO", "PNL")).toBe(true);
    expect(canEdit("CFO", "PNL")).toBe(false);
    expect(canEdit("CFO", "PLAN")).toBe(false);
  });
  it("engineers edit only their own tasks", () => {
    expect(canView("ENGINEER", "PLAN")).toBe(true);
    expect(canEditItem("ENGINEER", "PLAN", false)).toBe(false);
    expect(canEditItem("ENGINEER", "PLAN", true)).toBe(true);
    expect(canEditItem("MODULE_LEAD", "PLAN", false)).toBe(true);
  });
  it("customers approve sign-offs but never see performance", () => {
    expect(canApprove("CUST_SPONSOR", "REQUIREMENTS")).toBe(true);
    expect(canView("CUST_SPONSOR", "PERFORMANCE")).toBe(false);
  });
  it("resource performance: managers yes, delivery manager no via matrix", () => {
    expect(canView("PROGRAM_MGR", "PERFORMANCE")).toBe(true);
    expect(canEdit("PROGRAM_MGR", "PERFORMANCE")).toBe(false);
  });
});

describe("program scope", () => {
  const pm = { orgRole: "PROGRAM_MGR" as const, memberships: [{ programId: "A", role: "PROGRAM_MGR" as const }, { programId: "B", role: "ENGINEER" as const }] };
  it("members see only their programs, with the role held there", () => {
    expect(programScope(pm)).toEqual(["A", "B"]);
    expect(roleIn(pm, "A")).toBe("PROGRAM_MGR");
    expect(roleIn(pm, "B")).toBe("ENGINEER");
    expect(roleIn(pm, "C")).toBeNull();
  });
  it("org-wide roles see every program", () => {
    expect(programScope({ orgRole: "CEO", memberships: [] })).toBe("ALL");
    expect(roleIn({ orgRole: "CFO", memberships: [] }, "X")).toBe("CFO");
  });
  it("the top-bar program switcher narrows lists to one program but not access", () => {
    expect(programScope({ ...pm, focusProgramId: "B" })).toEqual(["B"]);
    expect(programScope({ orgRole: "CEO", memberships: [], focusProgramId: "Z" })).toEqual(["Z"]);
    expect(accessScope({ ...pm, focusProgramId: "B" })).toEqual(["A", "B"]);
    expect(canOpenProgram({ ...pm, focusProgramId: "B" }, "A")).toBe(true);
    // A program the user can't open is ignored (All Programs).
    expect(programScope({ ...pm, focusProgramId: "C" })).toEqual(["A", "B"]);
    expect(programScope({ ...pm, focusProgramId: null })).toEqual(["A", "B"]);
  });
  it("closed programs leave the lists unless picked in the switcher", () => {
    const closed = { closedProgramIds: ["B"], openProgramIds: ["A", "C"] };
    expect(programScope({ ...pm, ...closed })).toEqual(["A"]);
    expect(programScope({ orgRole: "CEO", memberships: [], ...closed })).toEqual(["A", "C"]);
    expect(programScope({ orgRole: "CEO", memberships: [], closedProgramIds: [], openProgramIds: ["A"] })).toBe("ALL");
    expect(programScope({ ...pm, ...closed, focusProgramId: "B" })).toEqual(["B"]);
    expect(canOpenProgram({ ...pm, ...closed }, "B")).toBe(true);
  });
});

describe("granting access", () => {
  it("program managers grant up to Module Lead", () => {
    expect(canGrant("PROGRAM_MGR", "MODULE_LEAD", "ORANE")).toBe(true);
    expect(canGrant("PROGRAM_MGR", "PROGRAM_MGR", "ORANE")).toBe(false);
    expect(canGrant("PROGRAM_MGR", "DELIVERY_MGR", "ORANE")).toBe(false);
  });
  it("only Portfolio Manager or Admin grant Program Manager", () => {
    expect(canGrant("PORTFOLIO_MGR", "PROGRAM_MGR", "ORANE")).toBe(true);
    expect(canGrant("ADMIN", "PROGRAM_MGR", "ORANE")).toBe(true);
    expect(canGrant("PORTFOLIO_MGR", "ADMIN", "ORANE")).toBe(false);
  });
  it("customer emails only get customer roles, and only customers get them", () => {
    expect(canGrant("ADMIN", "ENGINEER", "CUSTOMER")).toBe(false);
    expect(canGrant("PROGRAM_MGR", "CUST_PM", "CUSTOMER")).toBe(true);
    expect(canGrant("ADMIN", "CUST_PM", "ORANE")).toBe(false);
    expect(canGrant("ADMIN", "ENGINEER", "CONTRACTOR")).toBe(false);
  });
  it("others cannot grant", () => {
    expect(canGrant("DELIVERY_MGR", "ENGINEER", "ORANE")).toBe(false);
  });
});

describe("sidebar", () => {
  const ids = (r: Parameters<typeof navFor>[0], p: Parameters<typeof navFor>[1] = []) => navFor(r, p).map((n) => n.id);
  it("customers get the portal sidebar", () => {
    expect(ids("CUST_PM", ["CUST_PM"])).toContain("waiting");
    expect(ids("CUST_PM", ["CUST_PM"])).not.toContain("resources");
    expect(ids("CUST_PM", ["CUST_PM"])).not.toContain("mypulse");
  });
  it("internal users never see customer-only items", () => {
    expect(ids("ENGINEER", ["ENGINEER"])).not.toContain("waiting");
    expect(ids("ENGINEER", ["ENGINEER"])).not.toContain("admin");
    expect(ids("ADMIN")).toContain("admin");
  });
  it("a program role opens the items it allows", () => {
    expect(ids("ENGINEER", ["ENGINEER"])).not.toContain("access");
    expect(ids("ENGINEER", ["PROGRAM_MGR"])).toContain("access");
  });
});

describe("Global User", () => {
  it("opens every program at the org role, without money, never for customers", async () => {
    const { accessScope, roleIn, canSeeMoney } = await import("@/lib/permissions");
    const eng = { orgRole: "ENGINEER" as const, memberships: [], globalAccess: true };
    expect(accessScope(eng)).toBe("ALL");
    expect(roleIn(eng, "p1")).toBe("ENGINEER");
    expect(canSeeMoney(roleIn(eng, "p1")!)).toBe(false);
    expect(accessScope({ ...eng, globalAccess: false })).toEqual([]);
    expect(accessScope({ orgRole: "CUST_PM" as const, memberships: [], globalAccess: true })).toEqual([]);
  });
});
