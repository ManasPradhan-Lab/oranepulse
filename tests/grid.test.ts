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

import { codeOf, filterPicks, isBlankRow, milestonesFor } from "../src/lib/grid";
describe("grid pick lists", () => {
  const ms = [
    { id: "a", code: "M1", name: "Blueprint", due: null, streamId: null },
    { id: "b", code: "M2", name: "Build", due: null, streamId: "s" },
    { id: "c", code: "M2", name: "Build other", due: null, streamId: "s2" },
    { id: "d", code: "M3", name: "Module only", due: null, streamId: "s", moduleId: "other" },
  ];
  it("offers program, stream and own-module milestones only", () => {
    expect(milestonesFor(ms, { streamId: "s", moduleId: "m" }).map((m) => m.id)).toEqual(["a", "b"]);
    expect(milestonesFor(ms, { streamId: "s", moduleId: "other" }).map((m) => m.id)).toEqual(["a", "b", "d"]);
  });
  it("reads the code from a pick label", () => {
    expect(codeOf("m1 · Blueprint")).toBe("M1");
    expect(codeOf(" m2 ")).toBe("M2");
  });
  it("filters by typed text, exact and starts-with first", () => {
    const items = [{ label: "Ramesh" }, { label: "Ram" }, { label: "Sriram" }];
    expect(filterPicks(items, "ram").map((x) => x.label)).toEqual(["Ram", "Ramesh", "Sriram"]);
    expect(filterPicks(items, "")).toHaveLength(3);
  });
  it("knows an untouched new row", () => {
    expect(isBlankRow(row({ title: "" , plannedStart: null, plannedEnd: null }))).toBe(true);
    expect(isBlankRow(row({ title: "", owner: "Umar", plannedStart: null, plannedEnd: null }))).toBe(false);
  });
});

import { relevel, removeRows } from "../src/lib/grid";
describe("grid levels", () => {
  const R = (id: string, kind: "SECTION" | "TASK", parentId: string | null, depth: number) => ({ id, kind, parentId, depth, moduleId: "m", title: id });
  const base = [R("S", "SECTION", null, 0), R("A", "TASK", "S", 0), R("A1", "TASK", "A", 1), R("B", "TASK", "S", 0)];
  it("indents a task under the one above and outdents a subtask", () => {
    const r = relevel(base, "B", 1); if ("error" in r) throw new Error(r.error);
    expect(r.rows.find((x) => x.id === "B")).toMatchObject({ parentId: "A", depth: 1 });
    const o = relevel(base, "A1", -1); if ("error" in o) throw new Error(o.error);
    expect(o.rows.find((x) => x.id === "A1")).toMatchObject({ parentId: "S", depth: 0 });
  });
  it("outdents a top task into a section that takes the tasks after it", () => {
    const r = relevel(base, "A", -1); if ("error" in r) throw new Error(r.error);
    expect(r.rows.find((x) => x.id === "A")).toMatchObject({ kind: "SECTION", parentId: null, depth: 0 });
    expect(r.rows.find((x) => x.id === "A1")).toMatchObject({ parentId: "A", depth: 0 });
    expect(r.rows.find((x) => x.id === "B")).toMatchObject({ parentId: "A", depth: 0 });
  });
  it("indents a section into a task whose tasks become subtasks", () => {
    const rows = [R("S0", "SECTION", null, 0), ...base];
    const r = relevel(rows, "S", 1); if ("error" in r) throw new Error(r.error);
    expect(r.rows.find((x) => x.id === "S")).toMatchObject({ kind: "TASK", parentId: "S0", depth: 0 });
    expect(r.rows.find((x) => x.id === "A")).toMatchObject({ depth: 1 });
    expect(r.rows.find((x) => x.id === "A1")).toMatchObject({ depth: 2 });
  });
  it("deleting a parent lifts its rows a level", () => {
    const r = removeRows(base, new Set(["A"]));
    expect(r.rows.find((x) => x.id === "A1")).toMatchObject({ parentId: "S", depth: 0 });
    expect([...r.changed]).toEqual(["A1"]);
    const s = removeRows(base, new Set(["S"]));
    expect(s.rows.find((x) => x.id === "A")).toMatchObject({ parentId: null, depth: 0 });
  });
});

import { sectionRollup } from "../src/lib/grid";
describe("section roll-up", () => {
  it("takes the earliest start, latest end and weighted %", () => {
    const T = (id: string, parentId: string | null, ps: string, pe: string, pct: number, kind: "TASK" | "SECTION" = "TASK") =>
      ({ id, parentId, kind, plannedStart: ps || null, plannedEnd: pe || null, actualStart: null, actualEnd: null, pct });
    const m = sectionRollup([T("S", null, "", "", 0, "SECTION"), T("A", "S", "2027-01-05", "2027-01-10", 1), T("A1", "A", "2027-01-03", "2027-01-08", 1), T("B", "S", "2027-01-08", "2027-01-20", 0)]);
    expect(m.get("S")).toMatchObject({ plannedStart: "2027-01-03", plannedEnd: "2027-01-20", count: 2 });
    expect(m.get("S")!.pct).toBeCloseTo(5 / 17);
  });
});
