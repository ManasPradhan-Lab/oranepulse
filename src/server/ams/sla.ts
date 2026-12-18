// SLA clock for AMS tickets (shared note section 4). Pure functions, no DB, unit-tested in tests/ams-sla.test.ts.
// - P1 runs 24x7; other priorities count business minutes only (contract working days, hours, holidays).
// - The clock pauses while a ticket is Awaiting Customer (Ticket.pausedMinutes + the open pause since pausedSince).
// - State: On Track (< 75% used), At Risk (75-100%), Breached (> 100%), Paused, Met, Stopped · CR.
// Business hours use the contract's fixed UTC offset (EAT = +180, IST = +330). Neither has daylight saving.

export type Calendar = {
  utcOffsetMin: number;
  dayStart: string; // "09:00"
  dayEnd: string; // "18:00"
  workDays: number[]; // 0 Sunday .. 6 Saturday
  holidays: (Date | string)[];
};

export type Policy = { priority: string; responseMin: number; resolutionMin: number; clock24x7: boolean };

/** Defaults from the AMS prototype (Gold tier); a contract's own SlaPolicy rows win. */
export const DEFAULT_SLA: Policy[] = [
  { priority: "P1", responseMin: 15, resolutionMin: 240, clock24x7: true },
  { priority: "P2", responseMin: 30, resolutionMin: 480, clock24x7: false },
  { priority: "P3", responseMin: 120, resolutionMin: 1440, clock24x7: false },
  { priority: "P4", responseMin: 480, resolutionMin: 4320, clock24x7: false },
];
export const DEFAULT_CALENDAR: Calendar = { utcOffsetMin: 180, dayStart: "09:00", dayEnd: "18:00", workDays: [1, 2, 3, 4, 5], holidays: [] };
export const AT_RISK_PCT = 75;

const MIN = 60_000;
const DAY = 1440 * MIN;
const hm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return ((h || 0) * 60 + (m || 0)) * MIN;
};
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function holidaySet(cal: Calendar) {
  return new Set(cal.holidays.map((h) => (typeof h === "string" ? h.slice(0, 10) : h.toISOString().slice(0, 10))));
}

/** Working window [start, end) of the local day that starts at `dayMs` (local midnight, as a UTC-shifted number), or null. */
function window(dayMs: number, cal: Calendar, hol: Set<string>): [number, number] | null {
  if (!cal.workDays.includes(new Date(dayMs).getUTCDay()) || hol.has(isoDay(dayMs))) return null;
  const s = dayMs + hm(cal.dayStart), e = dayMs + hm(cal.dayEnd);
  return e > s ? [s, e] : null;
}

/** SLA minutes between two instants: wall-clock for 24x7, otherwise business minutes in the calendar. */
export function slaMinutes(from: Date, to: Date, cal: Calendar, is24x7: boolean): number {
  if (to <= from) return 0;
  if (is24x7) return Math.floor((+to - +from) / MIN);
  const off = cal.utcOffsetMin * MIN;
  const lf = +from + off, lt = +to + off;
  const hol = holidaySet(cal);
  let total = 0;
  for (let d = Math.floor(lf / DAY) * DAY; d < lt; d += DAY) {
    const w = window(d, cal, hol);
    if (!w) continue;
    const s = Math.max(w[0], lf), e = Math.min(w[1], lt);
    if (e > s) total += e - s;
  }
  return Math.floor(total / MIN);
}

/** The instant that is `minutes` SLA minutes after `from` (due dates). */
export function addSlaMinutes(from: Date, minutes: number, cal: Calendar, is24x7: boolean): Date {
  if (is24x7) return new Date(+from + minutes * MIN);
  const off = cal.utcOffsetMin * MIN;
  const hol = holidaySet(cal);
  const lf = +from + off;
  let left = minutes * MIN;
  for (let d = Math.floor(lf / DAY) * DAY, i = 0; i < 3660; d += DAY, i++) {
    const w = window(d, cal, hol);
    if (!w) continue;
    const s = Math.max(w[0], lf);
    if (w[1] <= s) continue;
    if (left <= w[1] - s) return new Date(s + left - off);
    left -= w[1] - s;
  }
  throw new Error("Calendar has no working time");
}

export type SlaInput = {
  status: string;
  priority: string;
  createdAt: Date;
  firstResponseAt?: Date | null;
  resolvedAt?: Date | null;
  pausedMinutes: number;
  pausedSince?: Date | null;
};

export type SlaLabel = "On Track" | "At Risk" | "Breached" | "Paused" | "Met" | "Stopped · CR";
export type SlaState = {
  label: SlaLabel;
  tone: "G" | "A" | "R" | "N" | "P";
  pct: number; // % of resolution time used
  usedMin: number;
  leftMin: number; // negative when over
  responseDue: Date;
  resolutionDue: Date;
  responseMet: boolean | null; // null while no response yet and not yet due
};

export const DONE_STATUSES = ["RESOLVED", "CLOSED", "READY_FOR_RETEST"];

export function policyFor(priority: string, policies: Policy[]): Policy {
  return policies.find((p) => p.priority === priority) ?? DEFAULT_SLA.find((p) => p.priority === priority) ?? DEFAULT_SLA[2];
}

export function slaState(t: SlaInput, policies: Policy[], cal: Calendar, now: Date = new Date()): SlaState {
  const p = policyFor(t.priority, policies);
  const x = p.clock24x7;
  const stop = t.resolvedAt ?? now;
  const openPause = t.pausedSince ? slaMinutes(t.pausedSince, stop, cal, x) : 0;
  const paused = t.pausedMinutes + openPause;
  const used = Math.max(0, slaMinutes(t.createdAt, stop, cal, x) - paused);
  const pct = Math.round((used / p.resolutionMin) * 100);
  const responseDue = addSlaMinutes(t.createdAt, p.responseMin, cal, x);
  const resolutionDue = addSlaMinutes(t.createdAt, p.resolutionMin + paused, cal, x);
  const responseMet = t.firstResponseAt ? t.firstResponseAt <= responseDue : now > responseDue ? false : null;
  const base = { pct, usedMin: used, leftMin: p.resolutionMin - used, responseDue, resolutionDue, responseMet };
  if (t.status === "CONVERTED_TO_CR") return { ...base, label: "Stopped · CR", tone: "P" };
  if (DONE_STATUSES.includes(t.status)) return { ...base, label: pct <= 100 ? "Met" : "Breached", tone: pct <= 100 ? "G" : "R" };
  if (t.status === "AWAITING_CUSTOMER") return { ...base, label: "Paused", tone: "N" };
  if (pct > 100) return { ...base, label: "Breached", tone: "R" };
  if (pct >= AT_RISK_PCT) return { ...base, label: "At Risk", tone: "A" };
  return { ...base, label: "On Track", tone: "G" };
}

export type Level = { level: string; triggerPct: number };
/** Default escalation matrix (prototype): L1 0%, L2 50%, L3 80%, L4 100%, L5 150% of the resolution SLA. */
export const DEFAULT_ESCALATION = [
  { level: "L1", contact: "Assigned Engineer", contactRole: null, triggerPct: 0, channels: "In-App" },
  { level: "L2", contact: "Module Lead", contactRole: "MODULE_LEAD", triggerPct: 50, channels: "In-App + Email" },
  { level: "L3", contact: "Delivery Manager", contactRole: "DELIVERY_MGR", triggerPct: 80, channels: "Email + SMS" },
  { level: "L4", contact: "Program Manager", contactRole: "PROGRAM_MGR", triggerPct: 100, channels: "Email + Call" },
  { level: "L5", contact: "Portfolio Manager + Customer Sponsor", contactRole: "PORTFOLIO_MGR", triggerPct: 150, channels: "Call" },
] as const;

/** The highest level whose trigger % has been reached. */
export function escalationLevel(pct: number, levels: Level[]): string {
  let lv = "L1";
  for (const l of [...levels].sort((a, b) => a.triggerPct - b.triggerPct)) if (pct >= l.triggerPct) lv = l.level;
  return lv;
}

/** "45 min", "2.5 h", "1.5 d" (24-hour days), with a minus sign when negative. */
export function minText(m: number): string {
  if (m < 0) return "−" + minText(-m);
  if (m >= 1440) return `${Math.round((m / 1440) * 10) / 10} d`;
  if (m >= 60) return `${Math.round((m / 60) * 10) / 10} h`;
  return `${Math.round(m)} min`;
}
