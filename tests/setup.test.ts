import { describe, expect, it } from "vitest";
import { setupSteps, streamKey } from "@/lib/setup";

const zero = { streams: 0, modules: 0, milestones: 0, members: 1, customFields: 0, tasks: 0, settingsChanged: 0 };
describe("setup wizard", () => {
  it("starts with nothing done", () => {
    expect(setupSteps(zero).filter((s) => s.done)).toHaveLength(0);
  });
  it("needs a stream and a module, and a second team member", () => {
    const s = setupSteps({ ...zero, streams: 1, modules: 0, members: 2 });
    expect(s.find((x) => x.key === "structure")!.done).toBe(false);
    expect(s.find((x) => x.key === "team")!.done).toBe(true);
  });
  it("marks settings optional and done when anything changed", () => {
    const f = setupSteps({ ...zero, settingsChanged: 1 }).find((x) => x.key === "fields")!;
    expect(f.optional).toBe(true);
    expect(f.done).toBe(true);
  });
  it("makes stream keys", () => {
    expect(streamKey("SAP Stabilisation")).toBe("SAP-STABILISATION");
    expect(streamKey(" Cyber & Security! ")).toBe("CYBER-SECURITY");
    expect(streamKey("***")).toBe("STREAM");
  });
});
