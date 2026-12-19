import { describe, expect, it } from "vitest";
import { formatDate, isoDate, parseDateInput } from "@/lib/dates";

const ref = new Date(2026, 11, 18); // 18 Dec 2026, local
const p = (s: string) => { const d = parseDateInput(s, ref); return d ? isoDate(d) : null; };

describe("quick date entry", () => {
  it("DDMM takes the current year", () => {
    expect(p("1812")).toBe("2026-12-18");
    expect(p("0503")).toBe("2026-03-05");
  });
  it("accepts separators and short forms", () => {
    expect(p("18/12")).toBe("2026-12-18");
    expect(p("5.3")).toBe("2026-03-05");
    expect(p("5-3")).toBe("2026-03-05");
    expect(p("18 12")).toBe("2026-12-18");
  });
  it("accepts a year when typed", () => {
    expect(p("181227")).toBe("2027-12-18");
    expect(p("18122027")).toBe("2027-12-18");
    expect(p("18/12/27")).toBe("2027-12-18");
    expect(p("2027-01-31")).toBe("2027-01-31");
  });
  it("accepts month names, including the display format", () => {
    expect(p("18 Dec 2026")).toBe("2026-12-18");
    expect(p("18 dec")).toBe("2026-12-18");
    expect(p("5-Mar-27")).toBe("2027-03-05");
    expect(p("18 December 2027")).toBe("2027-12-18");
    expect(p("18 Foo")).toBeNull();
    expect(p(formatDate(new Date("2027-02-28T00:00:00Z")))).toBe("2027-02-28");
  });
  it("today and relative days", () => {
    expect(p("t")).toBe("2026-12-18");
    expect(p("+3")).toBe("2026-12-21");
    expect(p("-18")).toBe("2026-11-30");
  });
  it("rejects impossible dates and junk", () => {
    expect(p("3102")).toBeNull();
    expect(p("2902")).toBeNull(); // 2026 is not a leap year
    expect(p("1312x")).toBeNull();
    expect(p("123")).toBeNull();
    expect(p("1813")).toBeNull();
  });
  it("formats as 18 Dec 2026", () => {
    expect(formatDate(new Date("2026-12-18T00:00:00Z"))).toBe("18 Dec 2026");
    expect(formatDate(null)).toBe("");
  });
});

describe("shortDate (grids)", () => {
  it("shows DD-MM-YY and reads back", async () => {
    const { shortDate, parseDateInput, isoDate } = await import("../src/lib/dates");
    expect(shortDate("2026-10-01")).toBe("01-10-26");
    expect(shortDate(new Date("2027-02-15T00:00:00Z"))).toBe("15-02-27");
    expect(shortDate(null)).toBe("");
    expect(isoDate(parseDateInput("01-10-26")!)).toBe("2026-10-01");
  });
});
