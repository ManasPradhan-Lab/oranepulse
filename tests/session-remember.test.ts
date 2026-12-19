import { describe, expect, it } from "vitest";
import { rememberDays, sessionHours, SESSION_HOURS } from "@/lib/session";

describe("remember me", () => {
  it("defaults to 30 days and can be turned off", () => {
    expect(rememberDays(undefined)).toBe(30);
    expect(rememberDays("")).toBe(30);
    expect(rememberDays("7")).toBe(7);
    expect(rememberDays("0")).toBe(0);
    expect(rememberDays("abc")).toBe(0);
    expect(rememberDays("9999")).toBe(365);
  });
  it("keeps a normal sign-in at 12 hours", () => {
    expect(sessionHours(false, 30)).toBe(SESSION_HOURS);
    expect(sessionHours(true, 30)).toBe(720);
    expect(sessionHours(true, 0)).toBe(SESSION_HOURS);
  });
});
