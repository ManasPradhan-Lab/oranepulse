import { describe, expect, it } from "vitest";
import { testLoginsAllowed } from "@/lib/testLogin";

describe("test logins", () => {
  const on = { AUTH_TEST_LOGINS: "true" } as unknown as NodeJS.ProcessEnv;
  it("only on localhost with the setting on", () => {
    expect(testLoginsAllowed("localhost:3000", on)).toBe(true);
    expect(testLoginsAllowed("127.0.0.1:3000", on)).toBe(true);
    expect(testLoginsAllowed("pulse.orane.in", on)).toBe(false);
    expect(testLoginsAllowed("localhost:3000", {} as NodeJS.ProcessEnv)).toBe(false);
    expect(testLoginsAllowed("localhost", { ...on, COOKIE_SECURE: "true" })).toBe(false);
  });
});
