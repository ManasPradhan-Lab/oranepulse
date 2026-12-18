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
  { key: "finance.forecastWindowDays", module: "Finance", type: "number", default: 90, min: 14, max: 365, unit: "days", label: "Forecast Finish Uses The Last" },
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
