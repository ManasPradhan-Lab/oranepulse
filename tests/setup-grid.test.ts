import { describe, expect, it } from "vitest";
import { headerMap, parseTsv, rowsFromMatrix, tidy } from "@/lib/setupColumns";
import { setupRollup } from "@/lib/setupRollup";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const T = { green: -0.05, amber: -0.15 };
const task = (moduleId: string, pct: number, milestoneId: string | null = null, ownerId = "u1") => ({ kind: "TASK", plannedStart: d("2026-01-01"), plannedEnd: d("2026-12-31"), pctComplete: pct, ownerId, milestoneId, moduleId });

describe("setup grid columns", () => {
  it("reads a block pasted from the EEP dashboard by its headings", () => {
    const m = parseTsv("Module / App\tWorkstream\tLead\tPlan sheet\tWeight (scope items)\nProject System (PS)\tSAP Stabilisation\tHarshal Sapkale\tPlan – PS\t164\nMaterials Management (MM)\tSAP Stabilisation\tUmar Aslam\tPlan – MM\t185\n");
    const rows = rowsFromMatrix("modules", m);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "Project System (PS)", code: "PS", stream: "SAP Stabilisation", lead: "Harshal Sapkale", weight: "164" });
  });
  it("reads a headerless block by position", () => {
    expect(rowsFromMatrix("streams", [["SAP Stabilisation", "40.0%"], ["Digital Apps", "35%"]])).toEqual([{ name: "SAP Stabilisation", weight: "40.0" }, { name: "Digital Apps", weight: "35" }]);
  });
  it("knows the template's own headings, with * and the Pulse ID", () => {
    expect(headerMap("milestones", ["Pulse ID", "Milestone Code *", "Milestone Name *", "Stream", "Module Code", "Planned Start", "Due Date"])).toEqual(["id", "code", "name", "stream", "module", "start", "end"]);
  });
  it("keeps quoted cells with tabs and new lines together", () => {
    expect(parseTsv('a\t"b\tc"\n"x\ny"\tz')).toEqual([["a", "b\tc"], ["x\ny", "z"]]);
  });
  it("takes the module code from the name only when the code is blank", () => {
    expect(tidy("modules", { name: "Finance (FI / CO)" }).code).toBe("FICO");
    expect(tidy("modules", { name: "Finance (FI / CO)", code: "FIN" }).code).toBe("FIN");
  });
});

describe("cross-check roll-up (EEP dashboard rules)", () => {
  const streams = [{ id: "SAP", weightPct: 40 }, { id: "DA", weightPct: 35 }, { id: "CY", weightPct: 20 }, { id: "IT", weightPct: 5 }];
  const modules = streams.map((s) => ({ id: `m-${s.id}`, streamId: s.id, parentId: null, weightPct: 0 }));
  const pcts: Record<string, number> = { SAP: 0.465, DA: 0.503, CY: 0.289, IT: 0.69 };
  const tasks = streams.map((s) => task(`m-${s.id}`, pcts[s.id], `ms-${s.id}`, s.id));
  const ms = streams.map((s) => ({ id: `ms-${s.id}`, code: "M1", streamId: s.id, moduleId: null }));
  const r = setupRollup(streams, modules, ms, tasks, d("2026-07-02"), T);
  it("program % = stream % weighted by stream weight, like the PROGRAMME TOTAL row", () => {
    expect(r.program.actual).toBeCloseTo(0.454, 3);
    expect(r.streams.get("SAP")!.contribution).toBeCloseTo(0.186, 3);
    expect(r.program.people).toBe(4);
  });
  it("combined milestone % is stream-weighted", () => {
    expect(r.combined.get("M1")!.actual).toBeCloseTo(0.454, 3);
  });
  it("RAG follows the program thresholds", () => {
    expect(r.streams.get("IT")!.rag).toBe("G");
    expect(r.streams.get("CY")!.rag).toBe("R");
  });
  it("sub-module tasks count in their parent; module weights weigh the stream", () => {
    const mods = [{ id: "A", streamId: "S", parentId: null, weightPct: 3 }, { id: "A1", streamId: "S", parentId: "A", weightPct: 0 }, { id: "B", streamId: "S", parentId: null, weightPct: 1 }];
    const x = setupRollup([{ id: "S", weightPct: 100 }], mods, [], [task("A1", 1), task("B", 0)], d("2026-07-02"), T);
    expect(x.modules.get("A")!.actual).toBe(1);
    expect(x.streams.get("S")!.actual).toBeCloseTo(0.75, 5);
  });
});

describe("program total", () => {
  it("counts a stream with no plan yet as 0% by its weight, so contributions add up", () => {
    const x = setupRollup([{ id: "A", weightPct: 60 }, { id: "B", weightPct: 40 }], [{ id: "a", streamId: "A", parentId: null, weightPct: 0 }], [], [{ ...task("a", 0.5), ownerId: null, ownerName: "Umar / Harshal" }], d("2026-07-02"), T);
    expect(x.program.actual).toBeCloseTo(0.3, 5);
    expect(x.streams.get("A")!.contribution + x.streams.get("B")!.contribution).toBeCloseTo(x.program.actual, 5);
    expect(x.program.people).toBe(2);
  });
});
