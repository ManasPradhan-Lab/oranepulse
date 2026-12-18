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
