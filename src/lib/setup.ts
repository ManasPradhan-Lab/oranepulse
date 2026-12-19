// Program setup (/programs/X/setup), shown as tabs or as a wizard that walks the same tabs in order.
// Categories (Manas 19 Dec): Master, Financial, Team, Roles, then Settings and the Plan. Pure, so the page and tests share it.
export type SetupCounts = {
  streams: number; modules: number; milestones: number; members: number; customFields: number; tasks: number; settingsChanged: number;
  contractValue?: boolean; billingLines?: number; paymentModel?: string; programManagers?: number; modulesWithoutLead?: number;
  documents?: number; detailsSet?: boolean;
};
export type SetupKey = "master" | "financial" | "documents" | "streams" | "modules" | "milestones" | "team" | "roles" | "fields" | "plan";
export type SetupStep = { key: SetupKey; title: string; done: boolean; optional?: boolean; hint: string };

/** Older links (?step=structure ...) open the tab that now holds them. */
export const STEP_ALIAS: Record<string, SetupKey> = { structure: "streams", details: "master", program: "master", payments: "financial", members: "team", settings: "fields" };

const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;
const MODEL_LABEL: Record<string, string> = { MILESTONE: "Milestone-Wise", ONE_TIME: "One-Time", MONTHLY: "Monthly", TM: "Time and Material", CUSTOM: "Custom" };

// Order (Manas 19 Dec): create the program, set up financials, add documents, then streams, modules (with sub-modules)
// and milestones (per stream, module or deliverable), then the team and roles, settings and the plan.
export function setupSteps(c: SetupCounts): SetupStep[] {
  const lines = c.billingLines ?? 0, model = c.paymentModel ?? "MILESTONE";
  const pgm = c.programManagers ?? 0, noLead = c.modulesWithoutLead ?? 0, docs = c.documents ?? 0;
  return [
    { key: "master", title: "Program", done: !!c.detailsSet, hint: !c.detailsSet ? "Add the customer and dates" : "Name, code, customer, dates, currency" },
    {
      key: "financial", title: "Financial", done: !!c.contractValue && (lines > 0 || model === "TM"),
      hint: `${MODEL_LABEL[model] ?? model}${lines ? `, ${n(lines, "payment")}` : c.contractValue ? ", no billing plan yet" : ", no contract value"}`,
    },
    { key: "documents", title: "Documents", done: docs > 0, optional: true, hint: docs ? n(docs, "document") : "Contract, SOW, plans" },
    { key: "streams", title: "Streams", done: c.streams > 0, hint: c.streams ? n(c.streams, "stream") : "Workstreams and their weights" },
    { key: "modules", title: "Modules", done: c.modules > 0, hint: c.modules ? n(c.modules, "module") : "Modules, sub-modules, leads, weights" },
    { key: "milestones", title: "Milestones", done: c.milestones > 0, hint: c.milestones ? n(c.milestones, "milestone") : "Per stream, module or deliverable" },
    { key: "team", title: "Team", done: c.members > 1, hint: n(c.members, "member") },
    { key: "roles", title: "Roles", done: pgm > 0 && noLead === 0, hint: pgm ? (noLead ? `${n(noLead, "module")} without a lead` : "Key roles and module leads set") : "No Program Manager yet" },
    { key: "fields", title: "Settings and Custom Fields", done: c.customFields > 0 || c.settingsChanged > 0, optional: true, hint: `${n(c.customFields, "custom field")}, ${n(c.settingsChanged, "setting")} changed` },
    { key: "plan", title: "Plan", done: c.tasks > 0, hint: c.tasks ? n(c.tasks, "task") : "Import the Excel plan or add tasks in the Plan Grid" },
  ];
}

/** Stream key used in ids and milestone refs: "SAP Stabilisation" -> "SAP-STABILISATION" (max 20). */
export function streamKey(name: string) {
  return name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "STREAM";
}
