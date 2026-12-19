import { describe, expect, it } from "vitest";
import { codeFormatError, normCode, suggestCode } from "@/lib/programCode";

describe("program short code", () => {
  it("allows 2-4 characters", () => {
    expect(codeFormatError("EEP")).toBeNull();
    expect(codeFormatError("EEPD")).toBeNull();
    expect(codeFormatError(normCode(" eep "))).toBeNull();
  });
  it("refuses longer or odd codes", () => {
    expect(codeFormatError("EEP-DEMO")).toMatch(/at most 4/);
    expect(codeFormatError("E")).toMatch(/2-4/);
    expect(codeFormatError("-EE")).toMatch(/2-4/);
    expect(codeFormatError("")).toMatch(/Enter/);
  });
  it("suggests a free 4-character code", () => {
    expect(suggestCode("EEP", new Set(["EEP", "EEP2"]))).toBe("EEP3");
    expect(suggestCode("FMCG-S4", new Set(["FMCG-S4"]))).toBe("FMC2");
    expect(suggestCode("EEP-AMS", new Set())).toBe("EEP2");
  });
});
