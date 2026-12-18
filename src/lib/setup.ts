// Program setup wizard: which steps are done. Pure, so the page and tests share it.
export type SetupCounts = { streams: number; modules: number; milestones: number; members: number; customFields: number; tasks: number; settingsChanged: number };
export type SetupStep = { key: "structure" | "milestones" | "team" | "fields" | "plan"; title: string; done: boolean; optional?: boolean; hint: string };

const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;

export function setupSteps(c: SetupCounts): SetupStep[] {
  return [
    { key: "structure", title: "Streams and Modules", done: c.streams > 0 && c.modules > 0, hint: c.modules ? `${n(c.streams, "stream")}, ${n(c.modules, "module")}` : "Add at least one stream and one module" },
    { key: "milestones", title: "Milestones", done: c.milestones > 0, hint: c.milestones ? n(c.milestones, "milestone") : "Add the contract milestones (M1, M2…)" },
    { key: "team", title: "Team", done: c.members > 1, hint: n(c.members, "member") },
    { key: "fields", title: "Settings and Custom Fields", done: c.customFields > 0 || c.settingsChanged > 0, optional: true, hint: `${n(c.customFields, "custom field")}, ${n(c.settingsChanged, "setting")} changed from default` },
    { key: "plan", title: "Import or Build the Plan", done: c.tasks > 0, hint: c.tasks ? n(c.tasks, "task") : "Import the Excel plan or add tasks in the Plan Grid" },
  ];
}

/** Stream key used in ids and milestone refs: "SAP Stabilisation" -> "SAP-STABILISATION" (max 20). */
export function streamKey(name: string) {
  return name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "STREAM";
}
