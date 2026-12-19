// Rules of the delivery records (module M2): Gap lifecycle, dependency escalation, risk scoring.
// Pure functions (no DB) so they are unit-tested and usable on server and client alike.

// ---------------------------------------------------------------- Gap lifecycle (FRD › Gap › solution › sign-off › docs)
export const GAP_STAGES = [
  { code: "NOT_STARTED", label: "Not Started" },
  { code: "IN_DEV", label: "In Development" },
  { code: "DEV_DONE", label: "Development Done" },
  { code: "UNIT_TESTED", label: "Unit Tested" },
  { code: "DEMO_DONE", label: "Demo Done" },
  { code: "IN_UAT", label: "In UAT" },
  { code: "SIGNED_OFF", label: "Signed Off" },
  { code: "DOCS_DONE", label: "Documents Done" },
] as const;
export type GapStage = (typeof GAP_STAGES)[number]["code"];
export const GAP_STAGE_CODES = GAP_STAGES.map((s) => s.code) as GapStage[];
const SIGNED = GAP_STAGE_CODES.indexOf("SIGNED_OFF");

export const stageIndex = (s: string) => Math.max(0, GAP_STAGE_CODES.indexOf(s as GapStage));
export const stageLabel = (s: string) => GAP_STAGES[stageIndex(s)].label;
export const isSignedOff = (s: string) => stageIndex(s) >= SIGNED;

/** Reads a typed stage ("In UAT", "in_uat", "6", "Signed off") as a stage code; null when unknown. */
export function parseStage(text: string): GapStage | null {
  const t = String(text ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (!t) return null;
  if (/^\d$/.test(t)) return GAP_STAGE_CODES[Number(t)] ?? null;
  const alias: Record<string, GapStage> = { "in dev": "IN_DEV", "dev done": "DEV_DONE", "docs done": "DOCS_DONE" };
  if (alias[t]) return alias[t];
  return GAP_STAGES.find((s) => s.label.toLowerCase() === t || s.code.toLowerCase().replace(/_/g, " ") === t)?.code ?? null;
}

/**
 * May a user move a Gap from one stage to another? Moving into, or back out of, Signed Off is a sign-off decision
 * (approve right); every other move is an edit. One step at a time, except an editor may reset to Not Started.
 */
export function stageMoveAllowed(from: string, to: string, may: { edit: boolean; approve: boolean }): string | null {
  const a = stageIndex(from), b = stageIndex(to);
  if (a === b) return "The Gap is already at that stage.";
  if (Math.abs(a - b) !== 1 && b !== 0) return "Move one stage at a time.";
  const crossesSignoff = (a < SIGNED && b >= SIGNED) || (a >= SIGNED && b < SIGNED);
  if (crossesSignoff) return may.approve ? null : "Only someone who can sign off requirements can do this.";
  return may.edit ? null : "You cannot change this Gap.";
}

/** Gap progress: average of its linked leaf tasks when there are any, else by stage (Docs Done = 100%). */
export function gapProgress(stage: string, tasks: { pctComplete: number }[]): number {
  if (tasks.length) return tasks.reduce((a, t) => a + t.pctComplete, 0) / tasks.length;
  return stageIndex(stage) / (GAP_STAGES.length - 1);
}

// ---------------------------------------------------------------- dependencies and escalation
export type EscRule = { level: string; daysLate: number; notify: string; enabled: boolean };

/** The default matrix from the v1 prototype; a program can change it (EscalationRule). */
export const DEFAULT_ESCALATION: EscRule[] = [
  { level: "L1", daysLate: 0, notify: "Module Lead", enabled: true },
  { level: "L2", daysLate: 14, notify: "Program Manager + Customer Project Manager (CPM)", enabled: true },
  { level: "L3", daysLate: 30, notify: "Delivery Head + Customer Sponsor", enabled: true },
];

/** When the register has no needed-by date, it is assumed to be raised + 14 days (shown as "est."); per program: setting "delivery.estimateLeadDays". */
export const ASSUMED_LEAD_DAYS = 14;

const DAY = 864e5;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY);

export function neededBy(dep: { neededBy: Date | null; raisedOn: Date | null }, leadDays = ASSUMED_LEAD_DAYS): { date: Date | null; estimated: boolean } {
  if (dep.neededBy) return { date: dep.neededBy, estimated: false };
  if (dep.raisedOn) return { date: new Date(dep.raisedOn.getTime() + leadDays * DAY), estimated: true };
  return { date: null, estimated: false };
}

/** Whole days past needed-by (0 when not late, closed or undated). */
export function daysLate(dep: { status: string; neededBy: Date | null; raisedOn: Date | null }, today: Date, leadDays = ASSUMED_LEAD_DAYS): number {
  if (dep.status !== "OPEN") return 0;
  const n = neededBy(dep, leadDays).date;
  if (!n) return 0;
  return Math.max(0, utcDay(today) - utcDay(n));
}

/**
 * Escalation level of an open dependency: the highest enabled level whose threshold it has reached. Past needed-by by
 * 0 days (due today or overdue) reaches L1 with the default matrix. Not yet due, closed or undated: null.
 */
export function escalationLevel(dep: { status: string; neededBy: Date | null; raisedOn: Date | null }, rules: EscRule[], today: Date, leadDays = ASSUMED_LEAD_DAYS): EscRule | null {
  if (dep.status !== "OPEN") return null;
  const n = neededBy(dep, leadDays).date;
  if (!n || utcDay(today) < utcDay(n)) return null;
  const late = utcDay(today) - utcDay(n);
  const hit = rules.filter((r) => r.enabled && late >= r.daysLate).sort((a, b) => a.daysLate - b.daysLate);
  return hit.at(-1) ?? null;
}

export const SIDES = ["CUSTOMER", "INTERNAL", "CONTRACTOR"] as const;
export type Side = (typeof SIDES)[number];
export const SIDE_LABEL: Record<Side, string> = { CUSTOMER: "Customer", INTERNAL: "Internal", CONTRACTOR: "Contractor" };
export function parseSide(text: string | null | undefined): Side {
  const t = String(text ?? "").trim().toUpperCase();
  if (t.startsWith("CUST") || t === "CLIENT") return "CUSTOMER";
  if (t.startsWith("CONTR") || t.startsWith("VENDOR") || t.startsWith("PARTNER")) return "CONTRACTOR";
  return "INTERNAL";
}

// ---------------------------------------------------------------- risks (5 x 5 heat map)
export const SEVERITIES = ["High", "Medium", "Low"] as const;
const SEV_DEFAULT: Record<string, [number, number]> = { high: [4, 4], medium: [3, 3], low: [2, 2] };

/** Likelihood and impact (1..5); taken from the severity when the register has no scores. */
export function riskScores(r: { likelihood: number | null; impactScore: number | null; severity: string | null }): [number, number] {
  const d = SEV_DEFAULT[String(r.severity ?? "").toLowerCase()] ?? [3, 3];
  const clamp = (n: number | null, f: number) => (n && n >= 1 && n <= 5 ? Math.round(n) : f);
  return [clamp(r.likelihood, d[0]), clamp(r.impactScore, d[1])];
}

/** Severity from likelihood x impact: 15+ High, 8+ Medium, else Low. */
export function severityOf(likelihood: number, impact: number): (typeof SEVERITIES)[number] {
  const s = likelihood * impact;
  return s >= 15 ? "High" : s >= 8 ? "Medium" : "Low";
}

/** Heat map counts: cells[impact-1][likelihood-1]. */
export function heatMap(risks: { likelihood: number | null; impactScore: number | null; severity: string | null }[]) {
  const cells = Array.from({ length: 5 }, () => Array(5).fill(0) as number[]);
  for (const r of risks) {
    const [l, i] = riskScores(r);
    cells[i - 1][l - 1]++;
  }
  return cells;
}

/** Status words are free text in the EEP workbook; these count as closed. */
export const isClosedStatus = (s: string | null | undefined) => /^(closed|done|resolved|received|complete|cancel)/i.test(String(s ?? "").trim());

/** What a dependency waits on, for lists: the description, else "<request type>: <first item covered>" (EEP register rows). */
export function depTitle(d: { description: string | null; requestType: string | null; itemsCovered: string | null }): string {
  if (d.description?.trim()) return d.description.trim();
  const items = (d.itemsCovered ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const head = items[0] ? `${items[0]}${items.length > 1 ? ` (+${items.length - 1} more)` : ""}` : "";
  return [d.requestType, head].filter(Boolean).join(": ") || "(No description)";
}

/** Kinds of Solution ID a Gap can have (RICEFW objects, configuration, standard). */
export const SOLUTION_TYPES = ["Report", "Interface", "Conversion", "Enhancement", "Form", "Workflow", "Configuration", "Standard", "Other"] as const;
