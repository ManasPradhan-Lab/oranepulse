import { describe, expect, it } from "vitest";
import {
  DEFAULT_ESCALATION, daysLate, escalationLevel, gapProgress, heatMap, isClosedStatus, neededBy, parseSide, parseStage,
  riskScores, severityOf, stageMoveAllowed,
} from "../src/lib/delivery";

const D = (s: string) => new Date(s + "T00:00:00Z");

describe("gap lifecycle", () => {
  it("parses typed stages", () => {
    expect(parseStage("In UAT")).toBe("IN_UAT");
    expect(parseStage("dev done")).toBe("DEV_DONE");
    expect(parseStage("signed_off")).toBe("SIGNED_OFF");
    expect(parseStage("6")).toBe("SIGNED_OFF");
    expect(parseStage("whatever")).toBeNull();
  });
  it("needs approve rights to cross sign-off, edit rights otherwise", () => {
    const editor = { edit: true, approve: false }, approver = { edit: false, approve: true };
    expect(stageMoveAllowed("NOT_STARTED", "IN_DEV", editor)).toBeNull();
    expect(stageMoveAllowed("NOT_STARTED", "IN_DEV", approver)).not.toBeNull();
    expect(stageMoveAllowed("IN_UAT", "SIGNED_OFF", editor)).not.toBeNull();
    expect(stageMoveAllowed("IN_UAT", "SIGNED_OFF", approver)).toBeNull();
    expect(stageMoveAllowed("SIGNED_OFF", "IN_UAT", editor)).not.toBeNull();
    expect(stageMoveAllowed("SIGNED_OFF", "DOCS_DONE", editor)).toBeNull();
    expect(stageMoveAllowed("IN_DEV", "IN_UAT", editor)).toMatch(/one stage/);
    expect(stageMoveAllowed("IN_UAT", "NOT_STARTED", editor)).toBeNull();
  });
  it("progress comes from tasks, else from the stage", () => {
    expect(gapProgress("NOT_STARTED", [{ pctComplete: 1 }, { pctComplete: 0 }])).toBe(0.5);
    expect(gapProgress("DOCS_DONE", [])).toBe(1);
    expect(gapProgress("NOT_STARTED", [])).toBe(0);
  });
});

describe("dependency escalation", () => {
  const today = D("2026-12-18");
  it("assumes raised + 14 days when needed-by is empty", () => {
    const n = neededBy({ neededBy: null, raisedOn: D("2026-12-01") });
    expect(n.estimated).toBe(true);
    expect(n.date?.toISOString().slice(0, 10)).toBe("2026-12-15");
  });
  it("counts days late only for open items", () => {
    expect(daysLate({ status: "OPEN", neededBy: D("2026-12-08"), raisedOn: null }, today)).toBe(10);
    expect(daysLate({ status: "CLOSED", neededBy: D("2026-12-08"), raisedOn: null }, today)).toBe(0);
    expect(daysLate({ status: "OPEN", neededBy: D("2026-12-30"), raisedOn: null }, today)).toBe(0);
  });
  it("climbs the matrix by days past needed-by", () => {
    const lv = (need: string) => escalationLevel({ status: "OPEN", neededBy: D(need), raisedOn: null }, DEFAULT_ESCALATION, today)?.level ?? null;
    expect(lv("2026-12-19")).toBeNull();
    expect(lv("2026-12-18")).toBe("L1");
    expect(lv("2026-12-04")).toBe("L2");
    expect(lv("2026-11-18")).toBe("L3");
  });
  it("skips disabled levels", () => {
    const rules = DEFAULT_ESCALATION.map((r) => (r.level === "L3" ? { ...r, enabled: false } : r));
    expect(escalationLevel({ status: "OPEN", neededBy: D("2026-10-01"), raisedOn: null }, rules, today)?.level).toBe("L2");
  });
  it("reads the owner side", () => {
    expect(parseSide("Customer")).toBe("CUSTOMER");
    expect(parseSide("contractor")).toBe("CONTRACTOR");
    expect(parseSide("")).toBe("INTERNAL");
  });
});

describe("risks", () => {
  it("scores from severity when no numbers are set", () => {
    expect(riskScores({ likelihood: null, impactScore: null, severity: "High" })).toEqual([4, 4]);
    expect(riskScores({ likelihood: 2, impactScore: 5, severity: "High" })).toEqual([2, 5]);
  });
  it("derives severity from the score", () => {
    expect(severityOf(5, 3)).toBe("High");
    expect(severityOf(2, 4)).toBe("Medium");
    expect(severityOf(1, 5)).toBe("Low");
  });
  it("builds a 5x5 heat map", () => {
    const m = heatMap([{ likelihood: 5, impactScore: 1, severity: null }, { likelihood: null, impactScore: null, severity: "Low" }]);
    expect(m[0][4]).toBe(1);
    expect(m[1][1]).toBe(1);
  });
  it("knows closed words", () => {
    expect(isClosedStatus("Closed")).toBe(true);
    expect(isClosedStatus("Open")).toBe(false);
  });
});

describe("dependency title", () => {
  it("falls back to request type and items covered", async () => {
    const { depTitle } = await import("../src/lib/delivery");
    expect(depTitle({ description: null, requestType: "Data", itemsCovered: "LG-001 Unit numbers\nLG-002 Rates" })).toBe("Data: LG-001 Unit numbers (+1 more)");
    expect(depTitle({ description: "Vendor extract", requestType: "Data", itemsCovered: null })).toBe("Vendor extract");
  });
});

describe("lead days setting", () => {
  it("uses the program's assumed lead time", () => {
    const n = neededBy({ neededBy: null, raisedOn: D("2026-12-01") }, 7);
    expect(n.date?.toISOString().slice(0, 10)).toBe("2026-12-08");
    expect(daysLate({ status: "OPEN", neededBy: null, raisedOn: D("2026-12-01") }, D("2026-12-18"), 7)).toBe(10);
  });
});
