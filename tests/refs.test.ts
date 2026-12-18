import { describe, expect, it } from "vitest";
import { formatRef, milestoneRef, nextProjectNumber, parseRef } from "@/lib/refs";

describe("reference numbers", () => {
  it("pads per code", () => {
    expect(formatRef(2001, "TSK", 42)).toBe("2001-TSK-0042");
    expect(formatRef(2001, "CR", 18)).toBe("2001-CR-018");
    expect(formatRef(3001, "INC", 1031)).toBe("3001-INC-1031");
    expect(formatRef(2001, "TSK", 12345)).toBe("2001-TSK-12345"); // grows past the width, never wraps
  });
  it("milestones use stream + M number", () => {
    expect(milestoneRef(2001, "SAP", "M1")).toBe("2001-MS-SAP-M1");
    expect(milestoneRef(2002, null, "M3")).toBe("2002-MS-M3");
  });
  it("parses full and partial references", () => {
    expect(parseRef("2001-TSK-0042")).toEqual({ projectNo: 2001, code: "TSK", n: 42 });
    expect(parseRef("cr-18")).toEqual({ projectNo: undefined, code: "CR", n: 18 });
    expect(parseRef("XYZ-1")).toBeNull();
    expect(parseRef("hello")).toBeNull();
  });
  it("next project number follows the engagement type digit", () => {
    expect(nextProjectNumber(2, [2001, 2002, 3001])).toBe(2003);
    expect(nextProjectNumber(1, [2001])).toBe(1001);
    expect(() => nextProjectNumber(4, [4999])).toThrow();
  });
});
