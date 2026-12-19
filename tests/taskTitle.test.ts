import { describe, expect, it } from "vitest";
import { cleanTitle, objectTitle } from "../src/lib/taskTitle";

describe("objectTitle", () => {
  it("joins type and description", () => expect(objectTitle("Interface", "Project Master Outbound")).toBe("Interface: Project Master Outbound"));
  it("drops a blank type instead of printing null", () => {
    expect(objectTitle(null, "Project Master Outbound")).toBe("Project Master Outbound");
    expect(objectTitle(undefined, "X")).toBe("X");
    expect(objectTitle("  ", "X")).toBe("X");
    expect(objectTitle("null", "X")).toBe("X");
  });
  it("falls back when the description is blank", () => expect(objectTitle("Report", null, "RICEFW_1")).toBe("Report: RICEFW_1"));
  it("caps at 200 characters", () => expect(objectTitle("T", "x".repeat(300))).toHaveLength(200));
});

describe("cleanTitle", () => {
  it("strips null: and undefined: prefixes", () => {
    expect(cleanTitle("null: Project Master Outbound")).toBe("Project Master Outbound");
    expect(cleanTitle("NULL:Project")).toBe("Project");
    expect(cleanTitle("undefined: null: X")).toBe("X");
  });
  it("leaves good titles alone and is idempotent", () => {
    expect(cleanTitle("Interface: Project Master Outbound")).toBeNull();
    expect(cleanTitle("Nullify duplicate vendors")).toBeNull();
    expect(cleanTitle(cleanTitle("null: X")!)).toBeNull();
  });
  it("never empties a title", () => expect(cleanTitle("null:")).toBeNull());
});
