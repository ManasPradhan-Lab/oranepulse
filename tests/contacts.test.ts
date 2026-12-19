import { describe, expect, it } from "vitest";
import { adminPasswordProblem, cleanEmail, cleanPhone, emailProblem, generatePassword, phoneProblem } from "@/lib/contacts";

describe("resource contacts", () => {
  it("email is required only with a Pulse account", () => {
    expect(emailProblem("", false)).toBeNull();
    expect(emailProblem("", true)).toMatch(/needs an email/);
    expect(emailProblem(cleanEmail("  Priya@Pulse.Local "), true)).toBeNull();
    expect(emailProblem("priya@", true)).toMatch(/look right/);
  });
  it("phone allows common formats and 6 to 15 digits", () => {
    expect(phoneProblem("")).toBeNull();
    expect(phoneProblem(cleanPhone(" +91 98765\u00a043210 "))).toBeNull();
    expect(phoneProblem("(022) 4567-8901")).toBeNull();
    expect(phoneProblem("12345")).toMatch(/6 to 15/);
    expect(phoneProblem("call me")).toMatch(/digits/);
  });
  it("generated passwords meet the sign-in rule", () => {
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let i = 0; i < 50; i++) {
      const p = generatePassword(rand);
      expect(p).toHaveLength(14);
      expect(adminPasswordProblem(p)).toBeNull();
    }
  });
});

describe("add users rows", () => {
  it("parses roles and organizations", async () => {
    const { checkUserRow, isBlank, toRole } = await import("@/lib/userRows");
    expect(toRole("module lead")).toBe("MODULE_LEAD");
    expect(toRole("Customer Project Manager")).toBe("CUST_PM");
    expect(isBlank({ org: "Orane" })).toBe(true);
    const cust = [{ id: "EEP", name: "Ethiopian Electric Power" }], progs = [{ id: "p1", code: "EEPD", customerId: "EEP" }];
    expect(checkUserRow({ name: "Ann Lee", email: "ann@x.com", role: "Engineer", org: "Orane", program: "eepd" }, cust, progs)).toMatchObject({ ok: true, row: { role: "ENGINEER", customerId: null, program: { id: "p1" } } });
    expect(checkUserRow({ name: "Abe T", email: "abe@x.com", role: "Customer Sponsor", program: "EEPD" }, cust, progs)).toMatchObject({ ok: true, row: { customerId: "EEP" } });
    expect(checkUserRow({ name: "Abe T", email: "abe@x.com", role: "Engineer", org: "Ethiopian Electric Power" }, cust, progs).ok).toBe(false);
    expect(checkUserRow({ name: "Abe T", email: "abe@x.com", role: "Wizard" }, cust, progs).ok).toBe(false);
  });
});
