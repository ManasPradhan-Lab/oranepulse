import "server-only";
// Per-program settings (Manas, 18 Dec: "whatever you do not understand keep a setting project-wise").
// Rule for every module: an assumption or unclear rule becomes an entry here with a sensible default,
// read with getSetting(programId, key). Program Settings (/programs/[code]/settings) lists and edits them all.
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { TIME_ZONES, tzLabel } from "@/server/settings/m6-types";

type Base = { key: string; module: string; label: string; help?: string };
export type SettingDef =
  | (Base & { type: "bool"; default: boolean })
  | (Base & { type: "number"; default: number | null; min?: number; max?: number; unit?: string }) // null default = "not set": the module applies its own fallback (e.g. per currency)
  | (Base & { type: "select"; default: string; options: { value: string; label: string }[] })
  | (Base & { type: "text"; default: string });

export const SETTINGS = [
  {
    key: "log.minRole", module: "Project Log", type: "select", default: "PROGRAM_MGR",
    label: "Who Can See The Project Log",
    help: "Program Manager and above by default. Choose Delivery Manager to let DMs see it too.",
    options: [{ value: "PROGRAM_MGR", label: "Program Manager and Above" }, { value: "DELIVERY_MGR", label: "Delivery Manager and Above" }],
  },
  { key: "log.feedDays", module: "Project Log", type: "number", default: 7, min: 1, max: 31, label: "Days Shown In The Status Bar Feed" },
  // AMS Change Board approval limits, in the program's currency. Empty = the default for that currency (src/server/ams/change-board.ts).
  { key: "ams.crLimitDm", module: "Change Board", type: "number", default: null, min: 0, label: "CR Approval: Delivery Manager Up To", help: "Internal approval by price. Empty = default (INR 5 L, USD 6,000)." },
  { key: "ams.crLimitPgm", module: "Change Board", type: "number", default: null, min: 0, label: "CR Approval: Program Manager Up To", help: "Above this the Portfolio Manager approves. Empty = default (INR 25 L, USD 30,000)." },
  { key: "ams.crLimitCpm", module: "Change Board", type: "number", default: null, min: 0, label: "CR Approval: Customer PM (CPM) Up To", help: "Above this the Customer Sponsor approves. Empty = default (INR 10 L, USD 12,000)." },
  { key: "ams.crMarginFloor", module: "Change Board", type: "number", default: 20, min: 0, max: 100, unit: "%", label: "CR Margin Floor", help: "Below this margin the Portfolio Manager always approves." },
  // People (M4): the three rules that were guesses when Attendance was built. Defaults = that behaviour.
  {
    key: "people.projectLevel", module: "People", type: "select", default: "STREAM",
    label: "What \"Project\" Means In Attendance Filters",
    help: "A stream inside this program (default), or the program itself (then the register shows no extra Project filter).",
    options: [{ value: "STREAM", label: "A Stream in the Program" }, { value: "PROGRAM", label: "The Program Itself" }],
  },
  {
    key: "people.unmarkedAbsent", module: "People", type: "bool", default: true,
    label: "Past Day Nobody Marked Counts As Absent",
    help: "On (default): a past working day with no attendance counts as Absent. Off: it counts as Work From Office. Applies to people whose main program is this one.",
  },
  {
    key: "people.dmCanEdit", module: "People", type: "bool", default: false,
    label: "Delivery Manager Changes Attendance And Decides Leave",
    help: "Off (default): Delivery Managers see the register only. People Manager, Program Manager, Module Lead and HR always can.",
  },
  {
    key: "meetings.timeZone", module: "Meetings", type: "select", default: "",
    label: "Meeting Time Zone",
    help: "Local Office Time means 10:00 is 10:00 wherever the meeting is held. Pick a zone to send invites in that zone.",
    options: TIME_ZONES.map((z) => ({ value: z, label: tzLabel(z) })),
  },
  {
    key: "meetings.actionTasks", module: "Meetings", type: "select", default: "ALWAYS",
    label: "Meeting Actions Become Tasks",
    help: "Always (Manas, 18 Dec): every action becomes a task on its owner's MyPulse, even when the meeting has no module.",
    options: [
      { value: "ALWAYS", label: "Always, for the Owner" },
      { value: "WHEN_MODULE", label: "Only When the Meeting Has a Module" },
      { value: "NEVER", label: "Never (Create Task by Hand)" },
    ],
  },
  {
    key: "meetings.fallbackModule", module: "Meetings", type: "text", default: "",
    label: "Module for Action Tasks Without a Module",
    help: "A module code of this program (e.g. PMO). Empty = the program's General (Program Level) bucket.",
  },
  // ---- Delivery records (M2). Manas confirmed the first two defaults (18 Dec).
  {
    key: "delivery.approversEditGaps", module: "Delivery", type: "bool", default: true,
    label: "Program and Portfolio Managers Can Edit Gaps",
    help: "They can import FRDs, add Gaps and move stages, not only sign off. Off: only Admin, Delivery Managers and Module Leads edit Gaps; Program Managers still sign off.",
  },
  {
    key: "delivery.customersSeeRisks", module: "Delivery", type: "bool", default: false,
    label: "Customers Can See The Risk Register",
    help: "Customer Sponsor, CPM and Customer Resources can read risks. They can never edit them.",
  },
  {
    key: "delivery.hideInternalFolders", module: "Delivery", type: "bool", default: true,
    label: "Hide Internal Folders From Customers",
    help: "Folders marked Internal, and everything in them, are hidden from customer users. Off: customers see them like any other folder.",
  },
  {
    key: "delivery.estimateLeadDays", module: "Delivery", type: "number", default: 14, min: 0, max: 365, unit: "days",
    label: "Days To Assume When A Dependency Has No Needed By Date",
    help: "Such a dependency is treated as due this many days after it was raised (shown as est.) for days late and escalation.",
  },
  // ---- Finance (M5 Insight: P&L, dashboards). Money settings; the P&L reads them with getSetting.
  {
    key: "finance.evMethod", module: "Finance", type: "select", default: "AUTO", label: "Earned Value Method",
    help: "Standard: contract value × % complete for projects, fees due to date for AMS.",
    options: [{ value: "AUTO", label: "Standard (by program type)" }, { value: "PROGRESS", label: "Contract Value × % Complete" }, { value: "FEES_DUE", label: "Billing Due To Date" }, { value: "BILLED", label: "Invoiced or Paid To Date" }],
  },
  {
    key: "finance.eacMethod", module: "Finance", type: "select", default: "CPI", label: "Forecast Cost at Completion",
    options: [{ value: "CPI", label: "Budget ÷ Cost Performance (Standard)" }, { value: "LINEAR", label: "Actual Cost ÷ % Complete" }],
  },
  { key: "finance.includeOverheads", module: "Finance", type: "bool", default: true, label: "Add Overheads To Cost", help: "Off = direct cost lines only." },
  { key: "finance.overheadPerEmployee", module: "Finance", type: "number", default: null, min: 0, unit: "per FTE per month", label: "Overhead per Employee", help: "Seat, laptop, IT, admin. Empty = standard (₹15,000 or $250 per FTE month)." },
  {
    key: "finance.companyOverheadMode", module: "Finance", type: "select", default: "PCT", label: "Company Overhead",
    options: [{ value: "PCT", label: "% of Direct Cost + Employee Overhead" }, { value: "FIXED", label: "Fixed Amount per Month" }],
  },
  { key: "finance.companyOverheadPct", module: "Finance", type: "number", default: 12, min: 0, max: 100, unit: "%", label: "Company Overhead %" },
  { key: "finance.companyOverheadFixed", module: "Finance", type: "number", default: null, min: 0, unit: "per month", label: "Company Overhead per Month (If Fixed)" },
  // Tasks: dependencies (Manas, 18 Dec: Asana-style, auto-complete when the blocker completes).
  {
    key: "tasks.autoCompleteDefault", module: "Tasks", type: "bool", default: true,
    label: "New Dependencies Auto-Complete By Default",
    help: "On (default): when you add \"waiting on\", the Auto box starts ticked, so the task completes itself once everything it waits on is complete. Each dependency can still be switched.",
  },
  // Closing a program (Manas 19 Dec: "When we close the program, all the tasks will be paused or closed"). src/lib/closeWork.ts
  {
    key: "program.closeTasks", module: "Close Program", type: "select", default: "PAUSE",
    label: "Open Tasks When The Program Closes",
    help: "Paused (default): every task not yet Complete goes On Hold, so it can be picked up again. Closed: it is marked Complete with today as its end date, but its % complete is left as it was. Either way open meeting actions, dependencies and tickets are closed, and nobody is asked to hand over work in a closed program.",
    options: [{ value: "PAUSE", label: "Paused (On Hold)" }, { value: "CLOSE", label: "Closed (Complete)" }],
  },
  // Tags (Manas 19 Dec: anyone can add, remove or search a tag on a task or document). Whether "anyone" includes customer users was not said.
  {
    key: "tags.customersCanTag", module: "Tags", type: "bool", default: false,
    label: "Customer Users Can Add And Remove Tags",
    help: "Off (default): customer users see tags and can search by them, but only internal users add or remove them. On: customers can tag the tasks and documents they can see.",
  },
  // Performance roll-up (Manas 19 Dec: an engineer's tasks roll up to the Module Lead, then Program, Delivery and Portfolio Manager).
  {
    key: "perf.rollupMethod", module: "Performance", type: "select", default: "TASKS",
    label: "How A Team Score Is Averaged",
    help: "Each Task Counts Once (default): all the team's tasks are pooled, so 10 tasks across 3 engineers are the lead's 10 tasks. Each Person Counts Once: every engineer is scored on their own tasks and the scores are averaged.",
    options: [{ value: "TASKS", label: "Each Task Counts Once" }, { value: "PEOPLE", label: "Each Person Counts Once" }],
  },
  {
    key: "perf.leadSubModules", module: "Performance", type: "bool", default: true,
    label: "Module Lead Includes Sub-Modules",
    help: "On (default): a Module Lead's roll-up also takes the tasks of every sub-module under their module. Off: only the modules they lead themselves.",
  },
  { key: "finance.forecastWindowDays", module: "Finance", type: "number", default: 90, min: 14, max: 365, unit: "days", label: "Forecast Finish Uses The Last" },
  // Program setup › Financial (how the customer pays). The billing schedule is built from these by src/lib/billingPlan.ts.
  {
    key: "finance.paymentModel", module: "Finance", type: "select", default: "MILESTONE", label: "Payment Model",
    help: "How the customer pays. Program Setup › Financial builds the billing schedule from it.",
    options: [
      { value: "MILESTONE", label: "Milestone-Wise" }, { value: "ONE_TIME", label: "One-Time Payment" },
      { value: "MONTHLY", label: "Monthly Fixed Fee" }, { value: "TM", label: "Time and Material" }, { value: "CUSTOM", label: "Custom Schedule" },
    ],
  },
  { key: "finance.advancePct", module: "Finance", type: "number", default: 0, min: 0, max: 100, unit: "%", label: "Advance (Mobilisation) Payment", help: "Paid at the start; taken pro rata off every later payment. 0 = none." },
  { key: "finance.retentionPct", module: "Finance", type: "number", default: 0, min: 0, max: 100, unit: "%", label: "Retention Held Back", help: "Kept from every payment and released at the end. 0 = none." },
  { key: "finance.paymentTermsDays", module: "Finance", type: "number", default: 30, min: 0, max: 365, unit: "days", label: "Payment Terms", help: "Payment is due this many days after the milestone, month end or date." },
  {
    key: "finance.oneTimeOn", module: "Finance", type: "select", default: "END", label: "One-Time Payment Falls On",
    options: [{ value: "START", label: "Program Start" }, { value: "END", label: "Program End (Go-Live)" }, { value: "DATE", label: "A Date" }],
  },
  { key: "finance.oneTimeDate", module: "Finance", type: "text", default: "", label: "One-Time Payment Date", help: "Used when the one-time payment falls on a date (YYYY-MM-DD)." },
  // ---- Milestones (Manas, 19 Dec: on a program already under way, type a milestone's progress by hand).
  {
    key: "milestone.progressSource", module: "Milestones", type: "select", default: "MANUAL",
    label: "Milestone Progress Typed By Hand",
    help: "Wins When Typed (default): a typed % is the milestone's progress until it is cleared. Only Without Tasks: the task roll-up wins as soon as the milestone has tasks.",
    options: [{ value: "MANUAL", label: "Wins When Typed" }, { value: "TASKS", label: "Only Without Tasks" }],
  },
] as const satisfies readonly SettingDef[];

export type SettingKey = (typeof SETTINGS)[number]["key"];
type DefOf<K extends SettingKey> = Extract<(typeof SETTINGS)[number], { key: K }>;
export type SettingValue<K extends SettingKey> = DefOf<K>["default"] extends boolean ? boolean : DefOf<K>["default"] extends number ? number : string;

export const settingDef = (key: string) => (SETTINGS as readonly SettingDef[]).find((s) => s.key === key);

/** Coerces a stored or submitted value to the setting's type; null when it is not valid. */
export function coerce(def: SettingDef, raw: unknown): boolean | number | string | null {
  switch (def.type) {
    case "bool": return raw === true || raw === "true" || raw === "on";
    case "number": {
      const n = Number(raw);
      if (!Number.isFinite(n) || (def.min != null && n < def.min) || (def.max != null && n > def.max)) return null;
      return n;
    }
    case "select": return def.options.some((o) => o.value === raw) ? String(raw) : null;
    case "text": return typeof raw === "string" ? raw.slice(0, 2000) : null;
  }
}

export async function getSetting<K extends SettingKey>(programId: string, key: K): Promise<SettingValue<K>> {
  const def = settingDef(key)!;
  const row = await db.programSetting.findUnique({ where: { programId_key: { programId, key } } });
  const v = row ? coerce(def, row.value) : null;
  return (v ?? def.default) as SettingValue<K>;
}

/** All settings of a program with their current values (defaults filled in). */
export async function allSettings(programId: string) {
  const rows = await db.programSetting.findMany({ where: { programId } });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return (SETTINGS as readonly SettingDef[]).map((def) => {
    const stored = byKey.has(def.key) ? coerce(def, byKey.get(def.key)) : null;
    return { def, value: stored ?? def.default, isDefault: stored == null };
  });
}

export async function setSetting(programId: string, key: string, raw: unknown, userId: string) {
  const def = settingDef(key);
  if (!def) throw new Error(`Unknown setting ${key}`);
  const v = coerce(def, raw);
  if (v == null) throw new Error(`Invalid value for ${def.label}`);
  const value = v as Prisma.InputJsonValue;
  await db.programSetting.upsert({ where: { programId_key: { programId, key } }, update: { value, updatedById: userId }, create: { programId, key, value, updatedById: userId } });
  return v;
}
