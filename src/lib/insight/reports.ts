// Reports (pulse-v1 work.js): delay analysis by cause, dependency ageing, weekly status text.
import { daysBetween } from "./finance";

export type Cause = "Customer" | "Internal" | "Contractor";
export const CAUSES: Cause[] = ["Customer", "Internal", "Contractor"];
export const CAUSE_COLOR: Record<Cause, string> = { Customer: "var(--r)", Internal: "var(--a)", Contractor: "var(--c-purple)" };

type LateTask = { id: string; side: string; ownerName: string | null; gapCodes: string[] };
type OpenDep = { taskId: string | null; linkedGapCodes: string[]; ownerSide: string | null; status: string };

/**
 * Why is a late task late? Customer when the task is the customer's (side or owner names the customer) or an open
 * customer dependency blocks it (linked by task or by Gap code); Contractor likewise; otherwise Internal.
 */
export function lateCause(t: LateTask, deps: OpenDep[], customerWords: string[] = []): Cause {
  const blocking = deps.filter((d) => d.status === "OPEN" && (d.taskId === t.id || d.linkedGapCodes.some((c) => t.gapCodes.includes(c))));
  const owner = (t.ownerName ?? "").toLowerCase();
  if (t.side === "CUSTOMER" || blocking.some((d) => d.ownerSide === "CUSTOMER") || customerWords.some((w) => w && owner.includes(w.toLowerCase()))) return "Customer";
  if (t.side === "CONTRACTOR" || blocking.some((d) => d.ownerSide === "CONTRACTOR") || /contract/.test(owner)) return "Contractor";
  return "Internal";
}

export const AGE_BANDS: [string, number, number][] = [
  ["0 to 7 Days", 0, 7], ["8 to 14 Days", 8, 14], ["15 to 30 Days", 15, 30], ["31 to 60 Days", 31, 60], ["Over 60 Days", 61, Infinity],
];

/** Index into AGE_BANDS for a dependency raised on `raised`, aged at `today`. */
export function ageBand(raised: Date | null, today: Date): number {
  const d = raised ? Math.max(0, daysBetween(raised, today)) : 0;
  return AGE_BANDS.findIndex(([, a, b]) => d >= a && d <= b);
}

export const ragWord = (r: string) => ({ G: "On Track", A: "At Risk", R: "Off Track", N: "Not Started" })[r] ?? r;

/** A readable line for a dependency: its description, else "Sign-off / confirmation · Real Estate (REFX) · CG-001 …". */
export function depTitle(d: { description?: string | null; requestType?: string | null; module?: string | null; itemsCovered?: string | null }) {
  if (d.description?.trim()) return d.description.trim();
  const items = (d.itemsCovered ?? "").split(/\r?\n/).filter(Boolean);
  return [d.requestType, d.module, items[0] ? items[0] + (items.length > 1 ? ` (+${items.length - 1} more)` : "") : null].filter(Boolean).join(" · ") || "Dependency";
}
