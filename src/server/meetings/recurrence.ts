// Meeting recurrence (ported from pulse-v1/js/meet.js occursOn/nextOcc/recText). Pure, unit-tested.
// Meeting times are "floating" wall-clock times: the UTC fields of Meeting.start hold the local date and time the
// organiser typed (10:00 is 10:00 for everyone in the meeting's office), the same as the prototype and the .ics file.

export type Freq = "NONE" | "DAILY" | "WEEKDAYS" | "WEEKLY" | "MONTHLY";
export const FREQS: Freq[] = ["NONE", "DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"];
export type Recur = { start: Date; recurFreq: string; recurEvery: number; recurDays: number[]; recurUntil: Date | null };

export const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = 864e5;
/** Midnight UTC of a date (the day key). */
export const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const dayKey = (d: Date) => dayOf(d).toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => new Date(dayOf(d).getTime() + n * DAY);

/** Does the meeting happen on this day? */
export function occursOn(m: Recur, day: Date): boolean {
  const first = dayOf(m.start);
  const d = dayOf(day);
  if (d < first) return false;
  if (m.recurUntil && d > dayOf(m.recurUntil)) return false;
  const diff = Math.round((d.getTime() - first.getTime()) / DAY);
  const every = Math.max(1, m.recurEvery || 1);
  const dow = d.getUTCDay();
  switch (m.recurFreq as Freq) {
    case "DAILY": return diff % every === 0;
    case "WEEKDAYS": return dow > 0 && dow < 6;
    case "MONTHLY": {
      // Day 31 in a 30-day month falls on the last day of that month.
      const want = first.getUTCDate();
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      const months = (d.getUTCFullYear() - first.getUTCFullYear()) * 12 + d.getUTCMonth() - first.getUTCMonth();
      return months % every === 0 && d.getUTCDate() === Math.min(want, last);
    }
    case "WEEKLY": {
      const days = m.recurDays?.length ? m.recurDays : [first.getUTCDay()];
      const week = Math.floor((diff + first.getUTCDay()) / 7);
      return days.includes(dow) && week % every === 0;
    }
    default: return diff === 0;
  }
}

/** Next day on or after `from` the meeting happens, within 400 days. */
export function nextOccurrence(m: Recur, from: Date): Date | null {
  for (let i = 0; i < 400; i++) { const d = addDays(from, i); if (occursOn(m, d)) return d; }
  return null;
}
/** Latest day on or before `from` the meeting happened. */
export function lastOccurrence(m: Recur, from: Date): Date | null {
  for (let i = 0; i < 400; i++) { const d = addDays(from, -i); if (d < dayOf(m.start)) return null; if (occursOn(m, d)) return d; }
  return null;
}

export function recurText(m: Recur): string {
  const every = Math.max(1, m.recurEvery || 1);
  const days = (m.recurDays?.length ? m.recurDays : [dayOf(m.start).getUTCDay()]).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WD[d]).join(", ");
  const t: Record<Freq, string> = {
    NONE: "Does Not Repeat",
    DAILY: every > 1 ? `Every ${every} Days` : "Daily",
    WEEKDAYS: "Every Weekday (Mon–Fri)",
    WEEKLY: every > 1 ? `Every ${every} Weeks on ${days}` : `Weekly on ${days}`,
    MONTHLY: (every > 1 ? `Every ${every} Months` : "Monthly") + ` on Day ${dayOf(m.start).getUTCDate()}`,
  };
  const s = t[m.recurFreq as Freq] ?? t.NONE;
  return m.recurUntil && m.recurFreq !== "NONE" ? `${s} until ${dayKey(m.recurUntil)}` : s;
}

/** "10:00" from the floating start. */
export const timeOf = (d: Date) => d.toISOString().slice(11, 16);
export const endTime = (d: Date, min: number) => new Date(d.getTime() + min * 60_000).toISOString().slice(11, 16);

/** RFC 5545 RRULE for the invite, or null. */
export function rrule(m: Recur): string | null {
  const until = m.recurUntil ? `;UNTIL=${dayKey(m.recurUntil).replace(/-/g, "")}T235959` : "";
  const every = Math.max(1, m.recurEvery || 1);
  const by = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  switch (m.recurFreq as Freq) {
    case "DAILY": return `FREQ=DAILY;INTERVAL=${every}${until}`;
    case "WEEKDAYS": return `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR${until}`;
    case "WEEKLY": return `FREQ=WEEKLY;INTERVAL=${every};BYDAY=${(m.recurDays?.length ? m.recurDays : [dayOf(m.start).getUTCDay()]).map((d) => by[d]).join(",")}${until}`;
    case "MONTHLY": return `FREQ=MONTHLY;INTERVAL=${every}${until}`;
    default: return null;
  }
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").slice(0, 15);

/** Calendar invite (.ics) with floating local times, like the prototype's Send Invite. */
export function toIcs(m: Recur & { id: string; title: string; durationMin: number; location?: string | null; ref?: string | null; notes?: string | null }, attendees: { name: string; email: string; optional?: boolean }[], timeZone = "") {
  const rr = rrule(m);
  const tz = timeZone ? `;TZID=${timeZone}` : ""; // program setting; empty = floating local office time
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Orane Pulse//Meetings//EN", "METHOD:REQUEST", "BEGIN:VEVENT",
    `UID:${m.id}@orane-pulse`, `DTSTAMP:${icsStamp(new Date())}Z`,
    `DTSTART${tz}:${icsStamp(m.start)}`, `DTEND${tz}:${icsStamp(new Date(m.start.getTime() + m.durationMin * 60_000))}`,
    `SUMMARY:${icsText((m.ref ? `[${m.ref}] ` : "") + m.title)}`,
    ...(m.location ? [`LOCATION:${icsText(m.location)}`] : []),
    ...(rr ? [`RRULE:${rr}`] : []),
    ...attendees.map((a) => `ATTENDEE;CN=${icsText(a.name)};ROLE=${a.optional ? "OPT" : "REQ"}-PARTICIPANT;RSVP=TRUE:mailto:${a.email}`),
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}
