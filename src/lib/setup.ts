// Program setup (/programs/X/setup), shown as tabs or as a wizard that walks the same tabs in order.
// Categories (Manas 19 Dec): Master, Financial, Team, Roles, then Settings and the Plan. Pure, so the page and tests share it.
export type SetupCounts = {
  streams: number; modules: number; milestones: number; members: number; customFields: number; tasks: number; settingsChanged: number;
  contractValue?: boolean; billingLines?: number; paymentModel?: string; programManagers?: number; modulesWithoutLead?: number;
};
export type SetupKey = "master" | "financial" | "team" | "roles" | "fields" | "plan";
export type SetupStep = { key: SetupKey; title: string; done: boolean; optional?: boolean; hint: string };

/** Older links (?step=structure, ?step=milestones) open the tab that now holds them. */
export const STEP_ALIAS: Record<string, SetupKey> = { structure: "master", details: "master", milestones: "financial", payments: "financial", members: "team", settings: "fields" };

const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;
const MODEL_LABEL: Record<string, string> = { MILESTONE: "Milestone-Wise", ONE_TIME: "One-Time", MONTHLY: "Monthly", TM: "Time and Material", CUSTOM: "Custom" };

export function setupSteps(c: SetupCounts): SetupStep[] {
  const lines = c.billingLines ?? 0, model = c.paymentModel ?? "MILESTONE";
  const pgm = c.programManagers ?? 0, noLead = c.modulesWithoutLead ?? 0;
  return [
    { key: "master", title: "Master", done: c.streams > 0 && c.modules > 0, hint: c.modules ? `Details, ${n(c.streams, "stream")}, ${n(c.modules, "module")}` : "Program details, streams and modules" },
    {
      key: "financial", title: "Financial", done: !!c.contractValue && (lines > 0 || model === "TM"),
      hint: `${MODEL_LABEL[model] ?? model}${c.milestones ? `, ${n(c.milestones, "milestone")}` : ""}${lines ? `, ${n(lines, "payment")}` : ""}`,
    },
    { key: "team", title: "Team", done: c.members > 1, hint: n(c.members, "member") },
    { key: "roles", title: "Roles", done: pgm > 0 && noLead === 0, hint: pgm ? (noLead ? `${n(noLead, "module")} without a lead` : "Key roles and module leads set") : "No Program Manager yet" },
    { key: "fields", title: "Settings and Custom Fields", done: c.customFields > 0 || c.settingsChanged > 0, optional: true, hint: `${n(c.customFields, "custom field")}, ${n(c.settingsChanged, "setting")} changed from default` },
    { key: "plan", title: "Plan", done: c.tasks > 0, hint: c.tasks ? n(c.tasks, "task") : "Import the Excel plan or add tasks in the Plan Grid" },
  ];
}

/** Stream key used in ids and milestone refs: "SAP Stabilisation" -> "SAP-STABILISATION" (max 20). */
export function streamKey(name: string) {
  return name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "STREAM";
}
