import { describe, expect, it } from "vitest";
import type { Role } from "@prisma/client";
import { canCreateMeeting, meetingRights } from "@/server/meetings/access";
import { canManageAccounts, canRevealAccount, changeDue, hasVault, registerFlag, registerScope } from "@/server/vault/rules";
import { parseCsvRecords } from "@/lib/csv";

const u = (orgRole: Role, memberships: [string, Role][] = [], id = "me") => ({ id, orgRole, memberships: memberships.map(([programId, role]) => ({ programId, role })) });
const pm = u("PROGRAM_MGR", [["EEP", "PROGRAM_MGR"]]);
const eng = u("ENGINEER", [["EEP", "ENGINEER"]]);
const cpm = u("CUST_PM", [["EEP", "CUST_PM"]]);
const res = u("CUST_RESOURCE", [["EEP", "CUST_RESOURCE"]]);
const hr = u("HR_EXEC");

describe("meeting rights", () => {
  const internal = { programId: "EEP", customer: false, createdById: "x" };
  const custMtg = { programId: "EEP", customer: true, createdById: "x" };
  it("program members see program meetings; outsiders do not", () => {
    expect(meetingRights(pm, internal)).toMatchObject({ view: true, edit: true });
    expect(meetingRights(u("ENGINEER", [["FMCG", "ENGINEER"]]), internal).view).toBe(false);
  });
  it("Engineers edit only meetings they created", () => {
    expect(meetingRights(eng, internal)).toMatchObject({ view: true, edit: false });
    expect(meetingRights(eng, { ...internal, createdById: "me" }).edit).toBe(true);
    expect(canCreateMeeting(eng, "EEP")).toBe(true);
  });
  it("customers see only customer meetings of their program", () => {
    expect(meetingRights(cpm, internal).view).toBe(false);
    expect(meetingRights(cpm, custMtg)).toMatchObject({ view: true, edit: true });
    expect(meetingRights(res, custMtg)).toMatchObject({ view: true, edit: false });
  });
  it("General meetings: every internal user sees, customers never", () => {
    const gen = { programId: null, customer: false, createdById: "x" };
    expect(meetingRights(hr, gen)).toMatchObject({ view: true, edit: false });
    expect(meetingRights(u("HR_HEAD"), gen).edit).toBe(true);
    expect(meetingRights(cpm, gen).view).toBe(false);
    expect(canCreateMeeting(eng, null)).toBe(false);
  });
});

describe("vault rules", () => {
  const acct = { programId: "EEP", revealRoles: ["DELIVERY_MGR"], ownerId: "x" };
  it("customers have no vault", () => { expect(hasVault(cpm)).toBe(false); expect(hasVault(eng)).toBe(true); });
  it("reveal needs a listed role, ownership or Admin", () => {
    expect(canRevealAccount(u("ADMIN"), acct)).toBe(true);
    expect(canRevealAccount(u("DELIVERY_MGR", [["EEP", "DELIVERY_MGR"]]), acct)).toBe(true);
    expect(canRevealAccount(pm, acct)).toBe(false); // manages, but not on the reveal list
    expect(canRevealAccount(eng, { ...acct, ownerId: "me" })).toBe(true);
  });
  it("Program Managers manage only their programs' accounts and register", () => {
    expect(canManageAccounts(pm, "EEP")).toBe(true);
    expect(canManageAccounts(pm, "FMCG")).toBe(false);
    expect(canManageAccounts(pm, null)).toBe(false);
    expect(registerScope(pm)).toEqual(["EEP"]);
    expect(registerScope(u("PORTFOLIO_MGR"))).toBe("ALL");
    expect(registerScope(eng)).toBeNull();
  });
  it("flags change due, expiry and leavers", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    expect(changeDue(new Date("2026-09-01T00:00:00Z"), now)).toBe(true);
    expect(changeDue(new Date("2026-11-01T00:00:00Z"), now)).toBe(false);
    expect(registerFlag({ status: "Active", expiresOn: new Date("2027-01-05T00:00:00Z") }, true, now)).toBe("Expiring");
    expect(registerFlag({ status: "Active", expiresOn: null }, false, now)).toBe("Leaver Still Has Access");
    expect(registerFlag({ status: "Requested", expiresOn: null }, true, now)).toBe("Requested");
  });
});

describe("csv", () => {
  it("reads quoted cells and lower-cases headers", () => {
    expect(parseCsvRecords('\uFEFFName,Note\n"Rao, Sanjay","say ""hi"""\n')).toEqual([{ name: "Rao, Sanjay", note: 'say "hi"' }]);
  });
});
