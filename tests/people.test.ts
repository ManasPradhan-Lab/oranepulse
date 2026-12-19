import { describe, expect, it } from "vitest";
import {
  allocationError, canSetGeneralManagement, GM_NO_ALLOC, band, projectCount, canChangeAttendance, canEditResource, freeFor, suggestAccessRole, canDecideLeave, canMarkSelf, canSeeAttendance, canSeePerformance, canTsAction, cellCode,
  disciplineScore, mainProgram, monthDays, nextCode, parseCsv, productivityScore, sheetHours, billableHours, toCsv, totals, tsWarnings, weekStart, workingDays,
  type Person, type Viewer,
} from "@/lib/people";

const V = (o: Partial<Viewer>): Viewer => ({ userId: "u", orgRole: "ENGINEER", memberships: [], ledModuleIds: [], resourceId: null, ...o });
const shivam: Person = { id: "R1", managerId: "umar", allocations: [{ programId: "EEP", moduleId: "MM" }] };

describe("attendance register cells", () => {
  it("marked wins, then holiday, weekend and future blank, past unmarked = not marked (absent)", () => {
    expect(cellCode({ marked: "WFH", date: "2026-12-12", today: "2026-12-18" })).toBe("WFH");
    expect(cellCode({ holiday: true, date: "2026-12-25", today: "2026-12-28" })).toBe("PH");
    expect(cellCode({ date: "2026-12-12", today: "2026-12-18" })).toBe(""); // Saturday
    expect(cellCode({ date: "2026-12-18", today: "2026-12-18" })).toBe(""); // today, not marked yet
    expect(cellCode({ date: "2026-12-17", today: "2026-12-18" })).toBe("NM");
  });
  it("totals count not-marked as absent and half days as half", () => {
    const t = totals(["WFO", "WFH", "HL", "L", "NM", "A", "", "PH"]);
    expect(t.absent).toBe(2);
    expect(t.presentDays).toBe(2.5);
    expect(t.leaveDays).toBe(1.5);
  });
  it("cycles codes and knows month and week shapes", () => {
    expect(nextCode(null)).toBe("WFO");
    expect(nextCode("A")).toBe("WFO");
    expect(monthDays(2026, 2)).toHaveLength(28);
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
    expect(workingDays("2026-12-24", "2026-12-28", new Set(["2026-12-25"]))).toEqual(["2026-12-24", "2026-12-28"]);
  });
});

describe("who sees and changes attendance (Manas, 18 Dec)", () => {
  it("HR, the People Manager, the Program Manager and the Module Lead may change it", () => {
    expect(canChangeAttendance(V({ orgRole: "HR_EXEC" }), shivam)).toBe(true);
    expect(canChangeAttendance(V({ userId: "umar", orgRole: "MODULE_LEAD" }), shivam)).toBe(true); // People Manager
    expect(canChangeAttendance(V({ orgRole: "PROGRAM_MGR", memberships: [{ programId: "EEP", role: "PROGRAM_MGR" }] }), shivam)).toBe(true);
    expect(canChangeAttendance(V({ orgRole: "MODULE_LEAD", memberships: [{ programId: "EEP", role: "MODULE_LEAD" }], ledModuleIds: ["MM"] }), shivam)).toBe(true);
  });
  it("others may not: another module's lead, another program's manager, CEO, engineers, customers", () => {
    expect(canChangeAttendance(V({ orgRole: "MODULE_LEAD", memberships: [{ programId: "EEP", role: "MODULE_LEAD" }], ledModuleIds: ["FIN"] }), shivam)).toBe(false);
    expect(canChangeAttendance(V({ orgRole: "PROGRAM_MGR", memberships: [{ programId: "FMCG", role: "PROGRAM_MGR" }] }), shivam)).toBe(false);
    expect(canChangeAttendance(V({ orgRole: "CEO" }), shivam)).toBe(false);
    expect(canChangeAttendance(V({ orgRole: "ENGINEER", resourceId: "R1" }), shivam)).toBe(false);
    expect(canChangeAttendance(V({ orgRole: "CUST_PM" }), shivam)).toBe(false);
  });
  it("visibility is scoped by role; customers never", () => {
    expect(canSeeAttendance(V({ orgRole: "CEO" }), shivam)).toBe(true);
    expect(canSeeAttendance(V({ orgRole: "DELIVERY_MGR", memberships: [{ programId: "EEP", role: "DELIVERY_MGR" }] }), shivam)).toBe(true);
    expect(canSeeAttendance(V({ orgRole: "ENGINEER", resourceId: "R2" }), shivam)).toBe(false);
    expect(canSeeAttendance(V({ orgRole: "ENGINEER", resourceId: "R1" }), shivam)).toBe(true);
    expect(canSeeAttendance(V({ orgRole: "CUST_SPONSOR" }), shivam)).toBe(false);
  });
  it("a person marks only today and only WFO / WFH / Client Site; never approves their own leave", () => {
    const me = V({ resourceId: "R1" });
    expect(canMarkSelf(me, shivam, "2026-12-18", "2026-12-18", "WFH")).toBe(true);
    expect(canMarkSelf(me, shivam, "2026-12-17", "2026-12-18", "WFH")).toBe(false);
    expect(canMarkSelf(me, shivam, "2026-12-18", "2026-12-18", "L")).toBe(false);
    expect(canDecideLeave(V({ orgRole: "HR_HEAD", resourceId: "R1" }), shivam)).toBe(false);
  });
});

describe("allocation", () => {
  it("blocks over-allocation across programs", () => {
    expect(allocationError([{ programId: "A", pct: 60 }], "B", 40)).toBeNull();
    expect(allocationError([{ programId: "A", pct: 60 }], "B", 50)).toMatch(/at most 40%/);
    expect(allocationError([{ programId: "A", pct: 60 }], "A", 100)).toBeNull(); // replacing its own line
  });
});

describe("timesheet chain", () => {
  const o = (x: object) => ({ isOwner: false, programRole: null, orgRole: "ENGINEER" as const, ...x });
  it("person submits, PM approves, HR verifies, Finance processes", () => {
    expect(canTsAction("SUBMIT", "DRAFT", o({ isOwner: true }))).toBe(true);
    expect(canTsAction("SUBMIT", "REJECTED", o({ isOwner: true }))).toBe(true);
    expect(canTsAction("APPROVE", "SUBMITTED", o({ programRole: "PROGRAM_MGR", orgRole: "PROGRAM_MGR" }))).toBe(true);
    expect(canTsAction("VERIFY", "PM_APPROVED", o({ orgRole: "HR_EXEC" }))).toBe(true);
    expect(canTsAction("PROCESS", "HR_VERIFIED", o({ orgRole: "CFO" }))).toBe(true);
  });
  it("steps cannot be skipped, and nobody approves their own", () => {
    expect(canTsAction("PROCESS", "SUBMITTED", o({ orgRole: "CFO" }))).toBe(false);
    expect(canTsAction("VERIFY", "SUBMITTED", o({ orgRole: "HR_HEAD" }))).toBe(false);
    expect(canTsAction("APPROVE", "SUBMITTED", o({ isOwner: true, programRole: "PROGRAM_MGR", orgRole: "PROGRAM_MGR" }))).toBe(false);
    expect(canTsAction("APPROVE", "SUBMITTED", o({ programRole: "ENGINEER" }))).toBe(false);
  });
  it("adds hours, keeps internal time out of billable and warns", () => {
    const ls = [{ category: null, hours: [8, 8, 8, 8, 8, 0] }, { category: "Internal (Non-Billable)", hours: [0, 0, 0, 0, 5, 0] }];
    expect(sheetHours(ls)).toBe(45);
    expect(billableHours(ls)).toBe(40);
    expect(tsWarnings(ls, [4])).toEqual(["Fri: 13 h is more than 12 h.", "Fri: hours booked on a leave day."]);
  });
});

describe("performance", () => {
  it("weights the parts with data and bands the score", () => {
    expect(disciplineScore({ marked: 1, meetings: 1, updates: 1, timesheet: 1, leaveAhead: 1 })).toBe(100);
    expect(disciplineScore({ marked: 0.8, meetings: null, updates: null, timesheet: null, leaveAhead: null })).toBe(80);
    expect(productivityScore({ onTime: null, effortAccuracy: null, throughput: null, quality: null })).toBeNull();
    expect(band(86).label).toBe("Strong");
    expect(band(54).label).toBe("Needs Attention");
  });
  it("own profile, managers and CEO/CFO/Admin; never customers", () => {
    expect(canSeePerformance(V({ resourceId: "R1" }), shivam)).toBe(true);
    expect(canSeePerformance(V({ resourceId: "R2" }), shivam)).toBe(false);
    expect(canSeePerformance(V({ orgRole: "CFO" }), shivam)).toBe(true);
    expect(canSeePerformance(V({ orgRole: "CUST_PM" }), shivam)).toBe(false);
  });
});

describe("CSV", () => {
  it("round-trips quotes, commas and new lines", () => {
    const rows = [["Name", "Note"], ["Das, Rohan", 'said "hi"\nok']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("per-program settings (Manas: keep unclear rules as settings)", () => {
  it("unmarked past day counts absent by default, office when the program says so", () => {
    expect(cellCode({ date: "2026-12-17", today: "2026-12-18" })).toBe("NM");
    expect(cellCode({ date: "2026-12-17", today: "2026-12-18", unmarkedAbsent: false })).toBe("NO");
    expect(totals(["NO", "WFO"]).WFO).toBe(2);
    expect(totals(["NO"]).absent).toBe(0);
  });
  it("Delivery Manager changes attendance only where the program allows it", () => {
    const dm = V({ orgRole: "DELIVERY_MGR", memberships: [{ programId: "EEP", role: "DELIVERY_MGR" }] });
    expect(canChangeAttendance(dm, shivam)).toBe(false);
    expect(canChangeAttendance({ ...dm, dmEditPrograms: ["EEP"] }, shivam)).toBe(true);
    expect(canChangeAttendance({ ...dm, dmEditPrograms: ["FMCG"] }, shivam)).toBe(false);
  });
  it("main program is the largest allocation", () => {
    expect(mainProgram([{ programId: "A", pct: 30 }, { programId: "B", pct: 70 }])).toBe("B");
    expect(mainProgram([])).toBeNull();
  });
});

describe("resource master data and allocation edits", () => {
  const pgmA = { orgRole: "ENGINEER" as const, memberships: [{ programId: "A", role: "PROGRAM_MGR" as const }] };
  it("Admin, HR and Portfolio Manager edit anyone; a Program Manager only people in their program or unallocated", () => {
    expect(canEditResource({ orgRole: "HR_EXEC", memberships: [] }, { allocations: [{ programId: "B", moduleId: null }] })).toBe(true);
    expect(canEditResource(pgmA, { allocations: [{ programId: "A", moduleId: null }] })).toBe(true);
    expect(canEditResource(pgmA, { allocations: [] })).toBe(true);
    expect(canEditResource(pgmA, { allocations: [{ programId: "B", moduleId: null }] })).toBe(false);
    expect(canEditResource({ orgRole: "ENGINEER", memberships: [] }, { allocations: [] })).toBe(false);
  });
  it("free share for a row counts every other program", () => {
    const cur = [{ programId: "A", pct: 60 }, { programId: "B", pct: 30 }];
    expect(freeFor(cur, "A")).toBe(70);
    expect(freeFor(cur, "C")).toBe(10);
    expect(allocationError(cur, "A", 75)).toMatch(/at most 70%/);
    expect(allocationError(cur, "A", 70)).toBeNull();
  });
});

describe("project role suggests an access role", () => {
  it("maps manager and lead roles, everything else Engineer, blank none", () => {
    expect(suggestAccessRole("Program Manager")).toBe("PROGRAM_MGR");
    expect(suggestAccessRole("Project Manager")).toBe("DELIVERY_MGR");
    expect(suggestAccessRole("Solution Architect")).toBe("MODULE_LEAD");
    expect(suggestAccessRole("Senior Consultant")).toBe("ENGINEER");
    expect(suggestAccessRole("")).toBeNull();
  });
});

describe("projectCount", () => {
  it("counts distinct programs at 1% or more, adding module rows of one program", () => {
    expect(projectCount([])).toBe(0);
    expect(projectCount([{ programId: "A", pct: 50 }, { programId: "A", pct: 20 }, { programId: "B", pct: 1 }, { programId: "C", pct: 0 }])).toBe(2);
  });
});

describe("General Management (Manas, 19 Dec)", () => {
  it("takes no program allocation, but 0% (team membership only) is fine", () => {
    expect(allocationError([], "A", 50, true)).toBe(GM_NO_ALLOC);
    expect(allocationError([], "A", 0, true)).toBeNull();
    expect(allocationError([], "A", 50, false)).toBeNull();
  });
  it("is switched by org-wide staffing roles only", () => {
    expect(canSetGeneralManagement("ADMIN")).toBe(true);
    expect(canSetGeneralManagement("HR_HEAD")).toBe(true);
    expect(canSetGeneralManagement("PORTFOLIO_MGR")).toBe(true);
    expect(canSetGeneralManagement("PROGRAM_MGR")).toBe(false);
    expect(canSetGeneralManagement("HR_EXEC")).toBe(false);
  });
});

describe("General Management column", () => {
  it("reads Organization (or Yes), Project, No; blank keeps it", async () => {
    const { parseGm, gmCell, gmLevelOf } = await import("../src/lib/people");
    expect(parseGm("Yes")).toBe("ORG");
    expect(parseGm("Organisation-level")).toBe("ORG");
    expect(parseGm(" project ")).toBe("PROJECT");
    expect(parseGm("Project-Level Overhead")).toBe("PROJECT");
    expect(parseGm("No")).toBe("OFF");
    expect(parseGm("")).toBeUndefined();
    expect(gmCell({ generalManagement: true, gmLevel: "PROJECT" })).toBe("Yes (Project)");
    expect(gmCell({ generalManagement: true, gmLevel: "ORG" })).toBe("Yes (Organization)");
    expect(gmLevelOf({ generalManagement: false, gmLevel: "PROJECT" })).toBeNull();
  });
});

describe("project-level overhead staff in P&L", () => {
  it("adds salary x allocation each month from the first cost month", async () => {
    const { projectOverheadLines } = await import("../src/lib/insight/finance");
    const d = (s: string) => new Date(s + "T00:00:00Z");
    const lines = projectOverheadLines([{ month: d("2026-10-01") }], [{ monthly: 200000, pct: 50 }, { monthly: 100000, pct: 100 }], d("2026-12-15"));
    expect(lines.map((l) => l.amount)).toEqual([200000, 200000, 200000]);
    expect(lines[0].category).toBe("PROJECT_OVERHEAD");
    expect(projectOverheadLines([], [{ monthly: 1, pct: 100 }], d("2026-12-15"))).toEqual([]);
  });
});
