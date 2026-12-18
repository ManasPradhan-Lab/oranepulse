import "server-only";
// M6 settings (Manas, 18 Dec: "whatever you do not understand, keep a setting project-wise").
// Per program: the shared registry in src/lib/settings.ts (meetings.timeZone, meetings.actionTasks,
// meetings.fallbackModule), edited on /programs/[code]/settings. Org-wide (AppSetting "org:m6"): personal vault
// unlock method and the time zone of General meetings, edited in Admin > Settings.
import { db } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { DEFAULT_ORG, type OrgM6, type ProgramM6 } from "./m6-types";

export * from "./m6-types";

export async function programM6(programId: string | null): Promise<ProgramM6> {
  if (!programId) { const o = await orgM6(); return { timeZone: o.generalTimeZone, actionTasks: "ALWAYS", fallbackModule: "" }; }
  const [timeZone, actionTasks, fallbackModule] = await Promise.all([
    getSetting(programId, "meetings.timeZone"), getSetting(programId, "meetings.actionTasks"), getSetting(programId, "meetings.fallbackModule"),
  ]);
  return { timeZone, actionTasks: actionTasks as ProgramM6["actionTasks"], fallbackModule: fallbackModule.trim().toUpperCase() };
}

export async function orgM6(): Promise<OrgM6> {
  const row = await db.appSetting.findUnique({ where: { key: "org:m6" } });
  return { ...DEFAULT_ORG, ...((row?.value as Partial<OrgM6>) ?? {}) };
}

export async function saveOrgM6(v: OrgM6, by: string) {
  await db.appSetting.upsert({ where: { key: "org:m6" }, update: { value: v, updatedBy: by }, create: { key: "org:m6", value: v, updatedBy: by } });
}
