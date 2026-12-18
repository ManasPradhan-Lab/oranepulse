import { describe, expect, it } from "vitest";
import { lastOccurrence, nextOccurrence, occursOn, recurText, rrule, toIcs, type Recur } from "@/server/meetings/recurrence";

const d = (s: string) => new Date(s + "T00:00:00Z");
const m = (o: Partial<Recur>): Recur => ({ start: new Date("2026-12-16T14:00:00Z"), recurFreq: "NONE", recurEvery: 1, recurDays: [], recurUntil: null, ...o });

describe("meeting recurrence", () => {
  it("one-off meetings happen once", () => {
    expect(occursOn(m({}), d("2026-12-16"))).toBe(true);
    expect(occursOn(m({}), d("2026-12-17"))).toBe(false);
  });
  it("weekdays skip the weekend", () => {
    const x = m({ recurFreq: "WEEKDAYS" });
    expect(occursOn(x, d("2026-12-18"))).toBe(true); // Fri
    expect(occursOn(x, d("2026-12-19"))).toBe(false); // Sat
    expect(occursOn(x, d("2026-12-15"))).toBe(false); // before start
  });
  it("weekly on chosen days, every 2 weeks", () => {
    const x = m({ recurFreq: "WEEKLY", recurEvery: 2, recurDays: [1, 3] }); // Mon, Wed; start Wed 16 Dec
    expect(occursOn(x, d("2026-12-16"))).toBe(true);
    expect(occursOn(x, d("2026-12-21"))).toBe(false); // next week's Monday is off
    expect(occursOn(x, d("2026-12-28"))).toBe(true);
    expect(recurText(x)).toBe("Every 2 Weeks on Mon, Wed");
  });
  it("monthly on day 31 falls on the last day of short months", () => {
    const x = m({ start: new Date("2027-01-31T10:00:00Z"), recurFreq: "MONTHLY" });
    expect(occursOn(x, d("2027-02-28"))).toBe(true);
    expect(occursOn(x, d("2027-03-31"))).toBe(true);
    expect(occursOn(x, d("2027-03-30"))).toBe(false);
  });
  it("stops after until", () => {
    const x = m({ recurFreq: "DAILY", recurUntil: d("2026-12-18") });
    expect(occursOn(x, d("2026-12-18"))).toBe(true);
    expect(occursOn(x, d("2026-12-19"))).toBe(false);
    expect(nextOccurrence(x, d("2026-12-19"))).toBeNull();
    expect(lastOccurrence(x, d("2026-12-25"))?.toISOString().slice(0, 10)).toBe("2026-12-18");
  });
  it("writes an RRULE and a floating-time invite", () => {
    const x = m({ recurFreq: "WEEKLY", recurDays: [5] });
    expect(rrule(x)).toBe("FREQ=WEEKLY;INTERVAL=1;BYDAY=FR");
    const ics = toIcs({ ...x, id: "abc", title: "MM, review", durationMin: 45, ref: "2001-MTG-0001" }, [{ name: "Umar", email: "umar@pulse.local" }]);
    expect(ics).toContain("DTSTART:20261216T140000\r\n");
    expect(ics).toContain("DTEND:20261216T144500\r\n");
    expect(ics).toContain("SUMMARY:[2001-MTG-0001] MM\\, review");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=FR");
    expect(ics).toContain("ATTENDEE;CN=Umar;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:umar@pulse.local");
    expect(toIcs({ ...x, id: "a", title: "t", durationMin: 30 }, [{ name: "A", email: "a@x", optional: true }])).toContain("ROLE=OPT-PARTICIPANT");
  });
});

import { dueWord, parseAction } from "@/server/meetings/quick-action";

describe("one-line meeting actions", () => {
  const now = new Date(2026, 11, 18); // Fri 18 Dec 2026
  const pool = [{ id: "u1", name: "Selam Bekele" }, { id: "u2", name: "Shivam Kumar" }, { id: "u3", name: "Umar" }];
  it("pulls the owner and the due day", () => {
    expect(parseAction("Send vendor list @Selam fri", pool, now)).toEqual({ title: "Send vendor list", owner: pool[0], due: "2026-12-25" });
    expect(parseAction("Retest GR posting @shivam tomorrow", pool, now)).toEqual({ title: "Retest GR posting", owner: pool[1], due: "2026-12-19" });
    expect(parseAction("Update tracker @Umar due 2512", pool, now)).toEqual({ title: "Update tracker", owner: pool[2], due: "2026-12-25" });
  });
  it("leaves unknown names and plain words alone", () => {
    expect(parseAction("Call @nobody about invoices", pool, now)).toEqual({ title: "Call @nobody about invoices", owner: undefined, due: "" });
  });
  it("relative days and next week", () => {
    expect(dueWord("+3d", now)).toBe("2026-12-21");
    expect(parseAction("Draft plan +3", pool, now).due).toBe("2026-12-21");
    expect(dueWord("next week", now)).toBe("2026-12-21");
    expect(dueWord("mon", now)).toBe("2026-12-21");
  });
});
