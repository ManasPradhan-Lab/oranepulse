import { describe, expect, it } from "vitest";
import { normalize, parseCell, parseStatus, parseTsv, toTsv, treeOrder, type GridRow } from "../src/lib/grid";

const row = (o: Partial<GridRow> = {}): GridRow => ({
  id: "t1", ref: "2001-TSK-0001", kind: "TASK", parentId: null, depth: 0, streamId: "s", moduleId: "m", moduleCode: "PS", title: "x",
  owner: null, ownerId: null, milestone: null, plannedStart: "2026-12-01", plannedEnd: "2026-12-20", actualStart: null, actualEnd: null,
  pct: 0, status: "NOT_STARTED", gaps: "", sortOrder: 0, ...o,
});

describe("grid cells", () => {
  it("parses quick dates", () => {
    expect(parseCell("plannedEnd", "1812", new Date("2026-06-01"))).toEqual({ patch: { plannedEnd: "2026-12-18" } });
    expect(parseCell("plannedEnd", "bad")).toHaveProperty("error");
    expect(parseCell("plannedEnd", "")).toEqual({ patch: { plannedEnd: null } });
  });
  it("parses % and status", () => {
    expect(parseCell("pct", "40%")).toEqual({ patch: { pct: 0.4 } });
    expect(parseCell("pct", "140")).toHaveProperty("error");
    expect(parseStatus("Done")).toBe("COMPLETE");
    expect(parseStatus("wip")).toBe("IN_PROGRESS");
    expect(parseStatus("x")).toBeNull();
  });
  it("keeps % and status consistent", () => {
    expect(normalize(row(), { pct: 1 }, "2026-12-18")).toMatchObject({ pct: 1, status: "COMPLETE", actualEnd: "2026-12-18", actualStart: "2026-12-01" });
    expect(normalize(row(), { pct: 0.3 }, "2026-12-18")).toMatchObject({ status: "IN_PROGRESS" });
    expect(normalize(row({ pct: 1, status: "COMPLETE", actualEnd: "2026-12-10", actualStart: "2026-12-01" }), { status: "IN_PROGRESS" }, "2026-12-18")).toMatchObject({ pct: 0.9, status: "IN_PROGRESS" });
  });
});

describe("clipboard", () => {
  it("round-trips Excel TSV with quotes, tabs and newlines", () => {
    const rows = [["a", "b\tc"], ['say "hi"', "line1\nline2"]];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
    expect(parseTsv("1\t2\r\n3\t4\r\n")).toEqual([["1", "2"], ["3", "4"]]);
  });
});

describe("tree order", () => {
  it("puts children under parents, modules in order", () => {
    const r = (id: string, parentId: string | null, moduleId: string, sortOrder: number) => ({ id, parentId, moduleId, sortOrder });
    const out = treeOrder([r("c", "a", "m1", 0), r("b", null, "m1", 2), r("a", null, "m1", 1), r("z", null, "m0", 5)], ["m0", "m1"]);
    expect(out.map((x) => x.id)).toEqual(["z", "a", "c", "b"]);
  });
});
