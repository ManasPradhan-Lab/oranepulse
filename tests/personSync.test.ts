import { describe, expect, it } from "vitest";
import { roleForResource, validEmail } from "@/lib/personSync";

describe("every resource is a user", () => {
  it("new logins get a role from the resource type", () => {
    expect(roleForResource({ resourceType: "Contractor" })).toBe("CONTRACTOR");
    expect(roleForResource({ resourceType: "Regular (Ethopia)" })).toBe("ENGINEER");
    expect(roleForResource({})).toBe("ENGINEER");
  });
  it("only real emails make a login", () => {
    expect(validEmail("a@b.co")).toBe(true);
    expect(validEmail("")).toBe(false);
    expect(validEmail("TBD")).toBe(false);
  });
});

describe("open positions", () => {
  it("are seats, not people", async () => {
    const { isPlaceholder } = await import("@/lib/personSync");
    expect(isPlaceholder("Open Position")).toBe(true);
    expect(isPlaceholder("TBD - Finance")).toBe(true);
    expect(isPlaceholder("Openshaw Kumar")).toBe(false);
  });
});
