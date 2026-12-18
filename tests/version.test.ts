import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { APP_VERSION, VERSIONS } from "../src/lib/version";
import { humanize, kindOf } from "../src/lib/projectLog-pure";

describe("version", () => {
  it("package.json matches the newest released version", () => {
    expect(JSON.parse(readFileSync("package.json", "utf8")).version).toBe(APP_VERSION);
  });
  it("versions are semver and newest first", () => {
    const rel = VERSIONS.filter((v) => v.version !== "Unreleased");
    for (const v of rel) expect(v.version).toMatch(/^\d+\.\d+\.\d+$/);
    const n = rel.map((v) => v.version.split(".").map(Number)).map(([a, b, c]) => a * 1e6 + b * 1e3 + c);
    expect([...n].sort((a, b) => b - a)).toEqual(n);
  });
});

describe("project log kinds", () => {
  it("classifies actions", () => {
    expect(kindOf("TASK_CREATED")).toBe("CREATE");
    expect(kindOf("GAPS_IMPORTED")).toBe("CREATE");
    expect(kindOf("TASK_UPDATED")).toBe("UPDATE");
    expect(kindOf("CR_STAGE")).toBe("UPDATE");
    expect(kindOf("DOCUMENT_DELETED")).toBe("DELETE");
    expect(kindOf("MEMBERSHIP_REMOVED")).toBe("DELETE");
    expect(kindOf("SIGN_IN")).toBeNull();
    expect(kindOf("DOCUMENT_DOWNLOADED")).toBeNull();
    expect(kindOf("SVC_REVEAL")).toBeNull();
  });
  it("humanizes", () => expect(humanize("TICKET_TO_CR")).toBe("ticket to CR"));
});
