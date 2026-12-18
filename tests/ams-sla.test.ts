import { describe, expect, it } from "vitest";
import { addSlaMinutes, DEFAULT_CALENDAR, DEFAULT_SLA, escalationLevel, slaMinutes, slaState } from "@/server/ams/sla";

const cal = DEFAULT_CALENDAR; // Mon-Fri 09:00-18:00 at UTC+3
// 18 Dec 2026 is a Friday. 09:00 EAT = 06:00 UTC.
const eat = (iso: string) => new Date(iso + "+03:00");

describe("SLA clock", () => {
  it("counts business minutes inside working hours only", () => {
    expect(slaMinutes(eat("2026-12-18T10:00"), eat("2026-12-18T12:30"), cal, false)).toBe(150);
    // Friday 17:00 to Monday 10:00 = 60 (Fri) + 60 (Mon)
    expect(slaMinutes(eat("2026-12-18T17:00"), eat("2026-12-21T10:00"), cal, false)).toBe(120);
    // before opening counts nothing
    expect(slaMinutes(eat("2026-12-18T06:00"), eat("2026-12-18T08:59"), cal, false)).toBe(0);
  });
  it("runs 24x7 for P1", () => {
    expect(slaMinutes(eat("2026-12-18T17:00"), eat("2026-12-19T01:00"), cal, true)).toBe(480);
  });
  it("skips holidays", () => {
    const h = { ...cal, holidays: ["2026-12-21"] };
    expect(slaMinutes(eat("2026-12-18T17:00"), eat("2026-12-22T10:00"), h, false)).toBe(120);
  });
  it("adds business minutes across a weekend", () => {
    expect(addSlaMinutes(eat("2026-12-18T17:00"), 120, cal, false).toISOString()).toBe(eat("2026-12-21T10:00").toISOString());
    expect(addSlaMinutes(eat("2026-12-19T12:00"), 30, cal, false).toISOString()).toBe(eat("2026-12-21T09:30").toISOString());
  });
  it("labels the state from the % of resolution time used", () => {
    const base = { priority: "P2", createdAt: eat("2026-12-18T09:00"), pausedMinutes: 0 }; // P2 = 480 business minutes
    expect(slaState({ ...base, status: "IN_PROGRESS" }, DEFAULT_SLA, cal, eat("2026-12-18T12:00")).label).toBe("On Track");
    expect(slaState({ ...base, status: "IN_PROGRESS" }, DEFAULT_SLA, cal, eat("2026-12-18T15:00")).label).toBe("At Risk");
    const br = slaState({ ...base, status: "IN_PROGRESS" }, DEFAULT_SLA, cal, eat("2026-12-21T10:00"));
    expect(br.label).toBe("Breached");
    expect(br.leftMin).toBe(480 - 600);
    expect(slaState({ ...base, status: "AWAITING_CUSTOMER", pausedSince: eat("2026-12-18T10:00") }, DEFAULT_SLA, cal, eat("2026-12-18T17:00")).label).toBe("Paused");
    expect(slaState({ ...base, status: "CONVERTED_TO_CR" }, DEFAULT_SLA, cal).label).toBe("Stopped · CR");
    expect(slaState({ ...base, status: "RESOLVED", resolvedAt: eat("2026-12-18T11:00") }, DEFAULT_SLA, cal).label).toBe("Met");
  });
  it("paused time moves the resolution due date", () => {
    const t = { priority: "P2", status: "IN_PROGRESS", createdAt: eat("2026-12-18T09:00"), pausedMinutes: 60 };
    const s = slaState(t, DEFAULT_SLA, cal, eat("2026-12-18T12:00"));
    expect(s.usedMin).toBe(120);
    expect(s.resolutionDue.toISOString()).toBe(eat("2026-12-18T18:00").toISOString()); // 480 + 60 paused = 540 business min from Fri 09:00
  });
  it("picks the escalation level from the matrix", () => {
    const m = [{ level: "L1", triggerPct: 0 }, { level: "L2", triggerPct: 50 }, { level: "L3", triggerPct: 80 }, { level: "L4", triggerPct: 100 }, { level: "L5", triggerPct: 150 }];
    expect(escalationLevel(10, m)).toBe("L1");
    expect(escalationLevel(80, m)).toBe("L3");
    expect(escalationLevel(151, m)).toBe("L5");
  });
});
