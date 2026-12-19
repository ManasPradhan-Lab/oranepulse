import { describe, expect, it } from "vitest";
import { setupSteps, STEP_ALIAS, streamKey } from "@/lib/setup";

const zero = { streams: 0, modules: 0, milestones: 0, members: 1, customFields: 0, tasks: 0, settingsChanged: 0 };
describe("setup wizard", () => {
  it("starts with nothing done", () => {
    expect(setupSteps(zero).filter((s) => s.done)).toHaveLength(0);
  });
  it("needs a stream and a module, and a second team member", () => {
    const s = setupSteps({ ...zero, streams: 1, modules: 0, members: 2 });
    expect(s.find((x) => x.key === "streams")!.done).toBe(true);
    expect(s.find((x) => x.key === "modules")!.done).toBe(false);
    expect(s.find((x) => x.key === "team")!.done).toBe(true);
  });
  it("marks settings optional and done when anything changed", () => {
    const f = setupSteps({ ...zero, settingsChanged: 1 }).find((x) => x.key === "fields")!;
    expect(f.optional).toBe(true);
    expect(f.done).toBe(true);
  });
  it("follows Manas's order: program, financials, documents, streams, modules, milestones, team, roles", () => {
    expect(setupSteps(zero).map((s) => s.key)).toEqual(["master", "financial", "documents", "streams", "modules", "milestones", "team", "roles", "fields", "plan"]);
  });
  it("marks Financial done with a contract value and a billing plan, or Time and Material", () => {
    const f = (c: Partial<typeof zero & { contractValue: boolean; billingLines: number; paymentModel: string }>) => setupSteps({ ...zero, ...c }).find((x) => x.key === "financial")!.done;
    expect(f({ contractValue: true })).toBe(false);
    expect(f({ contractValue: true, billingLines: 3 })).toBe(true);
    expect(f({ contractValue: true, paymentModel: "TM" })).toBe(true);
    expect(f({ billingLines: 3 })).toBe(false);
  });
  it("marks Roles done with a Program Manager and every module led", () => {
    const r = (pgm: number, noLead: number) => setupSteps({ ...zero, programManagers: pgm, modulesWithoutLead: noLead }).find((x) => x.key === "roles")!;
    expect(r(0, 0).done).toBe(false);
    expect(r(1, 2).done).toBe(false);
    expect(r(1, 2).hint).toContain("2 modules without a lead");
    expect(r(1, 0).done).toBe(true);
  });
  it("maps old step links to the new tabs", () => {
    expect(STEP_ALIAS.structure).toBe("streams");
    expect(STEP_ALIAS.details).toBe("master");
  });
  it("makes stream keys", () => {
    expect(streamKey("SAP Stabilisation")).toBe("SAP-STABILISATION");
    expect(streamKey(" Cyber & Security! ")).toBe("CYBER-SECURITY");
    expect(streamKey("***")).toBe("STREAM");
  });
});
