// Responsibility Handover (Manas, 19 Dec): move one person's open work to another person.
// - Marking a resource Resigned or Exited, switching their login to Inactive, or deleting them first asks
//   "Who is the replacement resource?". The replacement is required whenever they still hold open work.
// - Open work moves (tasks not Complete, module leads, open meeting actions, open dependencies, open tickets,
//   open risks / gaps / open items named for them, people they manage). Completed work keeps their name.
// - Who: Admin and Portfolio Manager across all programs; Program Manager and Delivery Manager (the project
//   manager role) within their own program.
// Pure (no database) so it can be unit-tested; the server side is src/server/handover/.
import type { Role } from "@prisma/client";
import { splitOwners } from "./assignees";

/** Staffing statuses that mean the person is leaving: setting one asks for a replacement. */
export const LEAVING_STATUSES = ["RESIGNED", "EXITED"] as const;
export const isLeavingStatus = (s: string | null | undefined) => (LEAVING_STATUSES as readonly string[]).includes(s ?? "");
/** True when a status change needs the replacement pop-up (moving into Resigned or Exited from anything else). */
export const needsReplacement = (from: string | null | undefined, to: string | null | undefined) => isLeavingStatus(to) && !isLeavingStatus(from);

const ORG_HANDOVER: Role[] = ["ADMIN", "PORTFOLIO_MGR"];
const PROGRAM_HANDOVER: Role[] = ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"];

export type HandoverRights = { all: boolean; programs: string[] };
/** All programs for Admin and Portfolio Manager (org role); otherwise the programs where they are Program or Delivery Manager. */
export function handoverRights(u: { orgRole: Role; memberships: { programId: string; role: Role }[] }): HandoverRights {
  if (ORG_HANDOVER.includes(u.orgRole)) return { all: true, programs: [] };
  return { all: false, programs: u.memberships.filter((m) => PROGRAM_HANDOVER.includes(m.role)).map((m) => m.programId) };
}
export const canHandOver = (r: HandoverRights) => r.all || r.programs.length > 0;
/** May hand over inside this program (null = records that belong to no program, such as people managed: org-wide only). */
export const mayHandOverIn = (r: HandoverRights, programId: string | null) => r.all || (!!programId && r.programs.includes(programId));

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Whether a typed owner cell ("Ravi / Anita", "Ravi and Anita") names this person. */
export const namesPerson = (text: string | null | undefined, name: string) => !!name.trim() && splitOwners(text).some((n) => same(n, name));
/**
 * The owner text with one person swapped for another. Several names stay joined with " / "; if the new person is
 * already named the old one is just dropped. Text that does not name the old person comes back unchanged.
 */
export function swapName(text: string | null | undefined, fromName: string, toName: string): string | null {
  if (!text || !namesPerson(text, fromName)) return text ?? null;
  const names = splitOwners(text);
  if (names.length === 1) return toName;
  const out: string[] = [];
  for (const n of names) {
    const v = same(n, fromName) ? toName : n;
    if (!out.some((o) => same(o, v))) out.push(v);
  }
  return out.join(" / ");
}

/** What the person did on a moved item, for the preview. */
export type HandoverPart = "Owner" | "Co-owner" | "Assignee" | "Owner (Typed Name)" | "Module Lead" | "Action Owner" | "Dependency Owner" | "Ticket Assignee" | "Risk Owner" | "Gap Owner" | "Open Item Owner" | "People Manager" | "Program Role";
export type HandoverKind = "TASK" | "MODULE" | "ACTION" | "DEPENDENCY" | "TICKET" | "RISK" | "GAP" | "OPEN_ITEM" | "REPORT" | "ROLE";
export type HandoverItem = { kind: HandoverKind; id: string; label: string; parts: HandoverPart[]; status?: string; programId: string | null };

export const KIND_LABEL: Record<HandoverKind, [one: string, many: string]> = {
  TASK: ["task", "tasks"], MODULE: ["module lead", "module leads"], ACTION: ["meeting action", "meeting actions"], DEPENDENCY: ["dependency", "dependencies"],
  TICKET: ["ticket", "tickets"], RISK: ["risk", "risks"], GAP: ["gap", "gaps"], OPEN_ITEM: ["open item", "open items"], REPORT: ["person managed", "people managed"],
  ROLE: ["program role", "program roles"],
};
/** "14 tasks, 1 module lead, 2 meeting actions" */
export function countLine(items: Pick<HandoverItem, "kind">[]): string {
  const n = new Map<HandoverKind, number>();
  for (const i of items) n.set(i.kind, (n.get(i.kind) ?? 0) + 1);
  return (Object.keys(KIND_LABEL) as HandoverKind[]).filter((k) => n.get(k)).map((k) => `${n.get(k)} ${KIND_LABEL[k][n.get(k) === 1 ? 0 : 1]}`).join(", ");
}
/** Items that count as work to hand over (a program role alone is not work: the replacement does not need one). */
export const openWork = (items: Pick<HandoverItem, "kind">[]) => items.filter((i) => i.kind !== "ROLE").length;

// ---------------------------------------------------------------- closing a program releases its people (Manas 19 Dec)
export type CloseRelease = { resourceId: string; name: string; pct: number; otherPct: number; toBench: boolean; seat: boolean };
/**
 * Everyone allocated to the program being closed: their allocation there goes to 0% (the row is released, the old %
 * stays in their History), and anyone left with no allocation anywhere moves from Active to On Bench. People in
 * another staffing status (Notice, Resigned, Long Leave, Exited) keep it.
 */
export function planCloseRelease(people: { resourceId: string; name: string; status: string; allocations: { programId: string; pct: number }[] }[], programId: string): CloseRelease[] {
  return people
    .filter((p) => p.allocations.some((a) => a.programId === programId))
    .map((p) => {
      const pct = p.allocations.find((a) => a.programId === programId)!.pct;
      const others = p.allocations.filter((a) => a.programId !== programId);
      // Open position / TBD seats are not people: the seat is released, nobody goes to the bench.
      const seat = /^(open position|open|tbd|tba|vacant|to be hired|new hire)\b/i.test(p.name.trim());
      return { resourceId: p.resourceId, name: p.name, pct, otherPct: others.reduce((s, a) => s + a.pct, 0), toBench: !seat && !others.length && p.status === "ACTIVE", seat };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
