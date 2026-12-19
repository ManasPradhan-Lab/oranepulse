import "server-only";
// Sidebar counts (Manas 19 Dec): when one program is picked in the top-bar switcher, each sidebar entry shows how many
// records that program has there. With All Programs, no counts. Keys are the nav ids in src/modules/registry.ts.
import { db } from "@/lib/db";

export async function navCounts(programId: string): Promise<Record<string, number>> {
  const inProgram = { module: { stream: { programId } } };
  const [tasks, requirements, dependencies, risks, decisions, deliverables, meetings, documents, tickets, crs, resources, timesheets] = await Promise.all([
    db.task.count({ where: { kind: "TASK", ...inProgram } }),
    db.gap.count({ where: { frd: inProgram } }),
    db.dependency.count({ where: { programId } }),
    db.risk.count({ where: { programId } }),
    db.openItem.count({ where: { programId } }),
    db.deliverable.count({ where: { programId } }),
    db.meeting.count({ where: { programId } }),
    db.document.count({ where: { programId } }),
    db.ticket.count({ where: { programId } }),
    db.changeRequest.count({ where: { programId } }),
    db.resource.count({ where: { status: { not: "EXITED" }, allocations: { some: { programId, pct: { gt: 0 } } } } }),
    db.timesheet.count({ where: { programId } }),
  ]);
  return { tasks, requirements, dependencies, risks, decisions, deliverables, meetings, documents, tickets, crs, resources, timesheets };
}
