import "server-only";
// Per-program settings (Manas, 18 Dec: "whatever you do not understand keep a setting project-wise").
// Rule for every module: an assumption or unclear rule becomes an entry here with a sensible default,
// read with getSetting(programId, key). Program Settings (/programs/[code]/settings) lists and edits them all.
import type { Prisma } from "@prisma/client";
import { db } from "./db";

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
