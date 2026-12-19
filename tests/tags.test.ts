import { describe, expect, it } from "vitest";
import { cleanTag, parseTags, tagHref, tagKey, TAG_MAX } from "@/lib/tags";

describe("tags", () => {
  it("cleans a tag", () => {
    expect(cleanTag("  #SAP   FI ")).toBe("SAP FI");
    expect(cleanTag("##x")).toBe("x");
    expect(cleanTag("a".repeat(60)).length).toBe(TAG_MAX);
  });
  it("matches without case", () => {
    expect(tagKey("Go Live")).toBe(tagKey(" go  live"));
  });
  it("splits a typed list and drops repeats", () => {
    expect(parseTags("SAP, sap; Cutover,, #Go Live\nUAT")).toEqual(["SAP", "Cutover", "Go Live", "UAT"]);
    expect(parseTags(null)).toEqual([]);
  });
  it("links to the tag search", () => {
    expect(tagHref("Go Live")).toBe("/tags?t=Go%20Live");
  });
});
