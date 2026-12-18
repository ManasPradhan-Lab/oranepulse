// Pure types, defaults and validation for M6 settings (shared by server code and tests).

/** "" = floating local office time (the default: 10:00 is 10:00 wherever the meeting is held). Otherwise an IANA zone. */
export type ProgramM6 = {
  timeZone: string;
  /** ALWAYS (default, Manas 18 Dec): every action becomes a task for its owner; without a module on the meeting it goes
   *  to fallbackModule (a module code), or else to the program's "General (Program Level)" bucket. WHEN_MODULE: only when the
   *  meeting has a module. NEVER: actions stay meeting actions until someone clicks Create Task. */
  actionTasks: "WHEN_MODULE" | "ALWAYS" | "NEVER";
  fallbackModule: string;
};
export type OrgM6 = {
  /** PASSPHRASE (default) or PASSPHRASE_AND_CODE: an emailed one-time code is also needed to open the personal vault. */
  vaultUnlock: "PASSPHRASE" | "PASSPHRASE_AND_CODE";
  generalTimeZone: string;
};

export const DEFAULT_PROGRAM: ProgramM6 = { timeZone: "", actionTasks: "ALWAYS", fallbackModule: "" };
export const DEFAULT_ORG: OrgM6 = { vaultUnlock: "PASSPHRASE", generalTimeZone: "" };

export const TIME_ZONES = ["", "Africa/Addis_Ababa", "Asia/Kolkata", "Asia/Dubai", "Africa/Nairobi", "Europe/London", "Europe/Berlin", "America/New_York", "Asia/Singapore", "UTC"];
export const tzLabel = (tz: string) => (tz ? tz.replace(/_/g, " ") : "Local Office Time");
export const isTimeZone = (tz: string) => { if (!tz) return true; try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };

/** Which module an action's task goes to under the program's setting, or null (stay a meeting action). */
export function actionModuleCode(s: ProgramM6, meetingModules: string[]): "FIRST" | "FALLBACK" | null {
  if (s.actionTasks === "NEVER") return null;
  if (meetingModules.length) return "FIRST";
  return s.actionTasks === "ALWAYS" ? "FALLBACK" : null;
}
