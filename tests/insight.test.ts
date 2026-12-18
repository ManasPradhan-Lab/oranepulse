import { describe, it, expect } from "vitest";
import { pnl, pipeKind, pipeline, nextBilling, fmtMoney, monthEnds, plannedCurve, actualCurve, progressForecast, revenueCurves, costCurves, marginRag } from "../src/lib/insight/finance";
import { bucket } from "../src/lib/insight/mypulse";
import { lateCause, ageBand } from "../src/lib/insight/reports";
import { parseCsv, records, parseAmount, parseMonth, csvLine } from "../src/lib/insight/csv";
import { dashTabs } from "../src/lib/insight/tabs";
import { landingPath } from "../src/lib/permissions";

const D = (s: string) => new Date(s + "T00:00:00Z");
const today = D("2026-12-18");

describe("P&L", () => {
  it("margin is earned value minus cost", () => {
    const x = pnl({ contractValue: 1000, actualPct: 0.4, actualCost: 300 });
    expect(x.ev).toBe(400);
    expect(x.margin).toBe(100);
    expect(x.marginPct).toBeCloseTo(0.25);
    expect(x.eac).toBeCloseTo(750); // no budget: straight line
    expect(x.forecastMargin).toBeCloseTo(0.25);
  });
  it("forecast uses cost performance against the budget", () => {
    const x = pnl({ contractValue: 1000, actualPct: 0.5, actualCost: 400, budgetCost: 700 });
    expect(x.cpi).toBeCloseTo(350 / 400);
    expect(x.eac).toBeCloseTo(800);
    expect(x.forecastMargin).toBeCloseTo(0.2);
  });
  it("no progress means no margin percentage", () => {
    expect(pnl({ contractValue: 1000, actualPct: 0, actualCost: 50 }).marginPct).toBe(0);
  });
  it("margin health against target", () => {
    expect(marginRag(0.3, 25)).toBe("G");
    expect(marginRag(0.1, 25)).toBe("A");
    expect(marginRag(-0.01, 25)).toBe("R");
  });
});

describe("billing and pipeline", () => {
  const b = (due: string, status: string, amount = 100, milestoneRag: "G" | "A" | "R" | null = "G") => ({ id: due + status, programId: "P", label: "x", due: D(due), amount, status, milestoneRag });
  it("classifies lines", () => {
    expect(pipeKind(b("2026-12-01", "PAID"), today)).toBe("RECEIVED");
    expect(pipeKind(b("2026-12-01", "INVOICED"), today)).toBe("INVOICED");
    expect(pipeKind(b("2026-12-30", "PLANNED"), today)).toBe("ON_TRACK");
    expect(pipeKind(b("2026-12-30", "PLANNED", 100, "R"), today)).toBe("AT_RISK");
    expect(pipeKind(b("2026-12-10", "PLANNED"), today)).toBe("AT_RISK"); // overdue billing
  });
  it("buckets into this month, this quarter, next quarter", () => {
    const P = pipeline([b("2026-12-05", "PAID", 10), b("2026-11-05", "INVOICED", 20), b("2027-02-01", "PLANNED", 40), b("2027-05-01", "PLANNED", 80)], today);
    expect(P.map((p) => p.total)).toEqual([10, 30, 40]);
    expect(P[1].by.INVOICED).toBe(20);
    expect(P[2].sub).toBe("Jan to Mar 2027");
  });
  it("next billing is the oldest planned line", () => {
    expect(nextBilling([b("2027-02-01", "PLANNED"), b("2026-12-10", "PLANNED"), b("2026-11-01", "PAID")])?.due).toEqual(D("2026-12-10"));
  });
  it("formats money", () => {
    expect(fmtMoney(186_000_000, "INR")).toBe("₹18.60 Cr");
    expect(fmtMoney(4_250_000, "INR")).toBe("₹42.5 L");
    expect(fmtMoney(1_250_000, "USD")).toBe("$1.25M");
    expect(fmtMoney(null)).toBe("–");
  });
});

describe("S-curves", () => {
  const tasks = [{ kind: "TASK", plannedStart: D("2026-01-01"), plannedEnd: D("2026-12-31"), pctComplete: 0.3 }];
  const dates = monthEnds(D("2026-01-15"), D("2027-02-10"));
  it("month ends cover both ends", () => {
    expect(dates[0]).toEqual(D("2026-01-31"));
    expect(dates.at(-1)).toEqual(D("2027-02-28"));
  });
  it("planned curve rises to 100%", () => {
    const p = plannedCurve(tasks, dates);
    expect(p[0]).toBeGreaterThan(0);
    expect(p.at(-1)).toBe(1);
    expect([...p].sort((a, b) => a - b)).toEqual(p);
  });
  it("actual uses snapshots and stops at today", () => {
    const a = actualCurve(dates, [{ asOf: D("2026-06-30"), actualPct: 0.2, expectedPct: 0.5 }], today, 0.3);
    expect(a[4]).toBeNull(); // May: before the first snapshot
    expect(a[5]).toBe(0.2);
    expect(a[11]).toBe(0.3); // December holds today
    expect(a[12]).toBeNull();
  });
  it("forecast projects the recent pace", () => {
    const f = progressForecast(dates, [{ asOf: D("2026-10-19"), actualPct: 0.2, expectedPct: 0.5 }], today, 0.3);
    expect(f.pace).toBeCloseTo(0.1 / 60);
    expect(f.finish).toEqual(D("2028-02-12")); // 70 points left at 0.1 per 60 days
    expect(f.values[10]).toBeNull();
  });
  it("revenue: baseline, invoiced actual and forecast", () => {
    const bills = [
      { id: "1", programId: "P", label: "a", due: D("2026-03-31"), amount: 100, status: "PAID", invoicedOn: D("2026-03-31") },
      { id: "2", programId: "P", label: "b", due: D("2026-11-30"), amount: 50, status: "PLANNED" }, // overdue: lands in Dec
      { id: "3", programId: "P", label: "c", due: D("2027-01-31"), amount: 70, status: "PLANNED" },
    ];
    const r = revenueCurves(dates, bills, today);
    expect(r.baseline.at(-1)).toBe(220);
    expect(r.actual[2]).toBe(100);
    expect(r.actual[12]).toBeNull();
    expect(r.forecast[10]).toBeNull();
    expect(r.forecast[11]).toBe(150);
    expect(r.forecast[12]).toBe(220);
  });
  it("cost: budget baseline and forecast to EAC", () => {
    const planned = plannedCurve(tasks, dates);
    const c = costCurves(dates, planned, [{ month: D("2026-01-01"), amount: 100 }, { month: D("2026-06-01"), amount: 200 }], today, 1000, 900);
    expect(c.baseline!.at(-1)).toBe(1000);
    expect(c.actualNow).toBe(300);
    expect(c.forecast.at(-1)).toBeCloseTo(900);
  });
});

describe("MyPulse buckets", () => {
  const t = (end: string | null, pct = 0, status = "NOT_STARTED") => ({ pctComplete: pct, status, plannedEnd: end ? D(end) : null });
  it("sorts tasks by urgency", () => {
    expect(bucket(t("2026-12-10"), today)).toBe("OVERDUE");
    expect(bucket(t("2026-12-18"), today)).toBe("TODAY");
    expect(bucket(t("2026-12-24"), today)).toBe("WEEK");
    expect(bucket(t("2027-01-30", 0.2), today)).toBe("IN_PROGRESS");
    expect(bucket(t("2027-01-30"), today)).toBe("LATER");
    expect(bucket(t("2026-12-01", 1, "COMPLETE"), today)).toBe("DONE");
  });
});

describe("reports", () => {
  const dep = (o: Partial<{ taskId: string | null; linkedGapCodes: string[]; ownerSide: string | null; status: string }>) => ({ taskId: null, linkedGapCodes: [], ownerSide: "CUSTOMER", status: "OPEN", ...o });
  it("finds the cause of a delay", () => {
    expect(lateCause({ id: "T1", side: "INTERNAL", ownerName: "Umar", gapCodes: ["G-1"] }, [dep({ linkedGapCodes: ["G-1"] })])).toBe("Customer");
    expect(lateCause({ id: "T1", side: "INTERNAL", ownerName: "Umar", gapCodes: [] }, [dep({ taskId: "T1", ownerSide: "CONTRACTOR" })])).toBe("Contractor");
    expect(lateCause({ id: "T1", side: "INTERNAL", ownerName: "EEP finance team", gapCodes: [] }, [], ["EEP"])).toBe("Customer");
    expect(lateCause({ id: "T1", side: "INTERNAL", ownerName: "Umar", gapCodes: [] }, [dep({ taskId: "T1", status: "CLOSED" })])).toBe("Internal");
  });
  it("ages dependencies into bands", () => {
    expect(ageBand(D("2026-12-15"), today)).toBe(0);
    expect(ageBand(D("2026-11-30"), today)).toBe(2);
    expect(ageBand(D("2026-08-01"), today)).toBe(4);
  });
});

describe("CSV import", () => {
  it("parses quotes, commas and newlines", () => {
    const rows = parseCsv('\uFEFFLabel,Amount\r\n"M1, Go-Live","1,250,000"\n"Say ""hi""\nthere",5\n');
    expect(rows).toEqual([["Label", "Amount"], ["M1, Go-Live", "1,250,000"], ['Say "hi"\nthere', "5"]]);
    expect(records(rows)[0].get("amount")).toBe("1,250,000");
    expect(records(rows)[0].line).toBe(2);
  });
  it("round-trips through csvLine", () => {
    expect(parseCsv(csvLine(['a,b', 'c"d', 3]))).toEqual([["a,b", 'c"d', "3"]]);
  });
  it("reads amounts and months", () => {
    expect(parseAmount("₹1,25,000")).toBe(125000);
    expect(parseAmount("1.2M")).toBe(1_200_000);
    expect(parseAmount("abc")).toBeNull();
    expect(parseMonth("Dec 2026")).toEqual(D("2026-12-01"));
    expect(parseMonth("2026-11")).toEqual(D("2026-11-01"));
    expect(parseMonth("Nov-26")).toEqual(D("2026-11-01"));
    expect(parseMonth("18/12/2026")).toEqual(D("2026-12-01"));
    expect(parseMonth("2026-13")).toBeNull();
  });
});

describe("dashboards by role", () => {
  it("gives each role its tabs, default first", () => {
    expect(dashTabs("CEO", [])[0]).toBe("ceo-execution");
    expect(dashTabs("CFO", [])[0]).toBe("cfo");
    expect(dashTabs("PROGRAM_MGR", ["PROGRAM_MGR"])).toEqual(["program", "financial", "executive", "module"]);
    expect(dashTabs("DELIVERY_MGR", ["DELIVERY_MGR"])).not.toContain("financial");
    expect(dashTabs("MODULE_LEAD", ["MODULE_LEAD"])).toEqual(["module", "program"]);
    expect(dashTabs("ENGINEER", ["ENGINEER"])).toEqual([]);
    expect(dashTabs("CUST_PM", ["CUST_PM"])).toEqual([]);
  });
  it("lands each role on its dashboard", () => {
    expect(landingPath("CFO")).toBe("/dashboards/cfo");
    expect(landingPath("MODULE_LEAD")).toBe("/dashboards/module");
    expect(landingPath("CUST_PM")).toBe("/");
  });
});

import { overheadLines, standardPerEmployee } from "../src/lib/insight/finance";
describe("overheads", () => {
  const direct = [{ month: D("2026-10-01"), amount: 1000 }, { month: D("2026-11-01"), amount: 2000 }];
  it("charges employee overhead per FTE and company overhead as a % every month to today", () => {
    const L = overheadLines(direct, 2, { perEmployee: 100, mode: "PCT", pct: 10, fixedMonthly: 0 }, today);
    expect(L.filter((l) => l.category === "EMPLOYEE_OVERHEAD").map((l) => l.amount)).toEqual([200, 200, 200]); // Oct, Nov, Dec
    expect(L.filter((l) => l.category === "COMPANY_OVERHEAD").map((l) => l.amount)).toEqual([120, 220, 20]);
  });
  it("supports a fixed company overhead and no lines without direct cost", () => {
    const L = overheadLines(direct, 0, { perEmployee: 100, mode: "FIXED", pct: 10, fixedMonthly: 50 }, today);
    expect(L.map((l) => l.amount)).toEqual([50, 50, 50]);
    expect(overheadLines([], 3, { perEmployee: 100, mode: "PCT", pct: 10, fixedMonthly: 0 }, today)).toEqual([]);
  });
  it("has standard rates by currency", () => {
    expect(standardPerEmployee("INR")).toBe(15000);
    expect(standardPerEmployee("XYZ")).toBe(250);
  });
  it("reads lakh and crore", () => {
    expect(parseAmount("2L")).toBe(200000);
    expect(parseAmount("1.5Cr")).toBe(15_000_000);
  });
});

describe("finance settings", () => {
  it("LINEAR forecast ignores the budget", () => {
    expect(pnl({ contractValue: 1000, actualPct: 0.5, actualCost: 400, budgetCost: 700, eacMethod: "LINEAR" }).eac).toBeCloseTo(800);
    expect(pnl({ contractValue: 1000, actualPct: 0.25, actualCost: 400, budgetCost: 700, eacMethod: "LINEAR" }).eac).toBeCloseTo(1600);
  });
  it("forecast window changes which history sets the pace", () => {
    const snaps = [{ asOf: D("2026-06-21"), actualPct: 0.05, expectedPct: 0.1 }, { asOf: D("2026-11-18"), actualPct: 0.28, expectedPct: 0.4 }];
    const dates = monthEnds(D("2026-12-01"), D("2027-12-01"));
    expect(progressForecast(dates, snaps, today, 0.3, 30).pace).toBeCloseTo(0.02 / 30);
    expect(progressForecast(dates, snaps, today, 0.3, 365).pace).toBeCloseTo(0.25 / 180);
  });
});
