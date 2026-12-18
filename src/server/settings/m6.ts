import "server-only";
// M6 settings (Manas, 18 Dec: "whatever you do not understand, keep a setting, project-wise").
// Per program: meeting time zone and when meeting actions become tasks. Org-wide: personal vault unlock method and
// the time zone of General meetings. Stored in AppSetting as JSON; the values below are the defaults.
import { db } from "@/lib/db";
import { DEFAULT_ORG, DEFAULT_PROGRAM, type OrgM6, type ProgramM6 } from "./m6-types";

export * from "./m6-types";

const pkey = (programId: string) => `program:${programId}:m6`;

export async function programM6(programId: string | null): Promise<ProgramM6> {
  if (!programId) { const o = await orgM6(); return { ...DEFAULT_PROGRAM, timeZone: o.generalTimeZone }; }
  const row = await db.appSetting.findUnique({ where: { key: pkey(programId) } });
  return { ...DEFAULT_PROGRAM, ...((row?.value as Partial<ProgramM6>) ?? {}) };
}

export async function allProgramM6(ids: string[]): Promise<Map<string, ProgramM6>> {
  const rows = await db.appSetting.findMany({ where: { key: { in: ids.map(pkey) } } });
  return new Map(ids.map((id) => [id, { ...DEFAULT_PROGRAM, ...((rows.find((r) => r.key === pkey(id))?.value as Partial<ProgramM6>) ?? {}) }]));
}

export async function saveProgramM6(programId: string, v: ProgramM6, by: string) {
  await db.appSetting.upsert({ where: { key: pkey(programId) }, update: { value: v, updatedBy: by }, create: { key: pkey(programId), value: v, updatedBy: by } });
}

export async function orgM6(): Promise<OrgM6> {
  const row = await db.appSetting.findUnique({ where: { key: "org:m6" } });
  return { ...DEFAULT_ORG, ...((row?.value as Partial<OrgM6>) ?? {}) };
}

export async function saveOrgM6(v: OrgM6, by: string) {
  await db.appSetting.upsert({ where: { key: "org:m6" }, update: { value: v, updatedBy: by }, create: { key: "org:m6", value: v, updatedBy: by } });
}
