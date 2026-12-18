import { describe, expect, it } from "vitest";
import { allowedNext, ticketAccess } from "@/server/ams/tickets";
import { effectiveRules, refInSubject, render, threadSubject } from "@/server/ams/email-rules";
import { csvObjects, toCsv } from "@/server/ams/csv";

describe("ticket rules", () => {
  it("customers only close, reopen or retest", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    expect(allowedNext("INCIDENT", "RESOLVED", true, new Date("2026-12-16T12:00:00Z"), now)).toEqual(["CLOSED", "IN_PROGRESS"]);
    expect(allowedNext("INCIDENT", "RESOLVED", true, new Date("2026-12-01T12:00:00Z"), now)).toEqual(["CLOSED"]);
    expect(allowedNext("UAT_ISSUE", "READY_FOR_RETEST", true)).toEqual(["CLOSED", "FIXING"]);
    expect(allowedNext("INCIDENT", "IN_PROGRESS", true)).toEqual([]);
    expect(allowedNext("INCIDENT", "CONVERTED_TO_CR", false)).toEqual([]);
    expect(allowedNext("SR", "NEW", false)).toContain("AWAITING_CUSTOMER");
  });
  it("applies the permission matrix and customer visibility", () => {
    const t = { type: "INCIDENT" as const, raisedById: "u2", assigneeId: "u1" };
    expect(ticketAccess("ENGINEER", "u1", t).work).toBe(true);
    expect(ticketAccess("ENGINEER", "u9", t).work).toBe(false);
    expect(ticketAccess("ENGINEER", "u9", t).view).toBe(true);
    expect(ticketAccess("CUST_RESOURCE", "u9", t).view).toBe(false);
    expect(ticketAccess("CUST_RESOURCE", "u2", t).reply).toBe(true);
    expect(ticketAccess("CUST_PM", "u9", t)).toMatchObject({ view: true, customer: true, work: false, reply: true });
    expect(ticketAccess("CUST_SPONSOR", "u9", t).view).toBe(false); // Tickets area hidden for the Sponsor
    expect(ticketAccess("CEO", "u9", t)).toMatchObject({ view: true, work: false });
    expect(ticketAccess("HR_HEAD", "u9", t).view).toBe(false);
  });
});

describe("ticket emails", () => {
  it("renders placeholders and keeps the ticket number in the subject", () => {
    expect(render("[{id}] {subject} {nope}", { id: "3001-INC-1042", subject: "GR fails" })).toBe("[3001-INC-1042] GR fails {nope}");
    expect(threadSubject("Hello", "3001-INC-1042")).toBe("[3001-INC-1042] Hello");
    expect(refInSubject("RE: [3001-inc-1042] GR fails")).toBe("3001-INC-1042");
    expect(refInSubject("no number")).toBeNull();
  });
  it("program overrides win event by event", () => {
    const r = effectiveRules([{ event: "closed", enabled: false, to: [], cc: [], subjectTpl: "x", bodyTpl: "y" }]);
    expect(r).toHaveLength(13);
    expect(r.find((x) => x.event === "closed")?.enabled).toBe(false);
    expect(r.find((x) => x.event === "created")?.enabled).toBe(true);
  });
});

describe("csv", () => {
  it("round-trips quotes, commas and line breaks", () => {
    const text = toCsv([["A", "B"], ["x, y", 'say "hi"\nthere']]);
    expect(csvObjects(text)).toEqual([{ A: "x, y", B: 'say "hi"\nthere' }]);
  });
});
