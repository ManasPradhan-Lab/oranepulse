import { describe, expect, it } from "vitest";
import { actionModuleCode, DEFAULT_PROGRAM, isTimeZone } from "@/server/settings/m6-types";
import { toIcs } from "@/server/meetings/recurrence";

describe("M6 settings", () => {
  it("by default every action becomes a task, with or without a module (Manas, 18 Dec)", () => {
    expect(actionModuleCode(DEFAULT_PROGRAM, ["MM"])).toBe("FIRST");
    expect(actionModuleCode(DEFAULT_PROGRAM, [])).toBe("FALLBACK");
  });
  it("other modes", () => {
    expect(actionModuleCode({ ...DEFAULT_PROGRAM, actionTasks: "WHEN_MODULE" }, [])).toBeNull();
    expect(actionModuleCode({ ...DEFAULT_PROGRAM, actionTasks: "WHEN_MODULE" }, ["PS"])).toBe("FIRST");
    expect(actionModuleCode({ ...DEFAULT_PROGRAM, actionTasks: "NEVER" }, ["PS"])).toBeNull();
  });
  it("time zones", () => {
    expect(isTimeZone("")).toBe(true);
    expect(isTimeZone("Africa/Addis_Ababa")).toBe(true);
    expect(isTimeZone("Mars/Base")).toBe(false);
    const m = { id: "x", title: "T", durationMin: 30, start: new Date("2026-12-16T14:00:00Z"), recurFreq: "NONE", recurEvery: 1, recurDays: [], recurUntil: null };
    expect(toIcs(m, [], "Africa/Addis_Ababa")).toContain("DTSTART;TZID=Africa/Addis_Ababa:20261216T140000\r\n");
    expect(toIcs(m, [])).toContain("DTSTART:20261216T140000\r\n");
  });
});
