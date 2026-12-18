import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../src/lib/csv";

describe("csv", () => {
  it("reads quotes, commas and new lines inside cells", () => {
    expect(parseCsv('A,B\r\n"x, y","he said ""hi"""\n1,\n')).toEqual([["A", "B"], ["x, y", 'he said "hi"'], ["1", ""]]);
  });
  it("reads semicolon files", () => {
    expect(parseCsv("A;B\n1;2")).toEqual([["A", "B"], ["1", "2"]]);
  });
  it("round-trips", () => {
    const rows = [["Gap ID", "Title"], ["FG-1", 'Say "yes", then\nno']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});
