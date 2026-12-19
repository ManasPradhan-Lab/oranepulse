import "server-only";
// Project Log (Manas, 18 Dec): every creation, modification and deletion on a program, visible to Program Manager
// and above (setting log.minRole), shown live in the status bar for the last 7 days (setting log.feedDays).
// Rows live in AuditLog with programId + kind; audit() fills them in, resolving the program from the entity
// when the caller does not pass it. Closing a program purges only these rows (purgeProjectLog).
import { db } from "./db";
import { roleIn } from "./permissions";
import { getSetting } from "./settings";
import type { Role } from "@prisma/client";

import { humanize, kindOf, type LogKind } from "./projectLog-pure";
export { humanize, kindOf, type LogKind };

type Lookup = (id: string) => Promise<{ programId: string | null; ref?: string | null } | null>;
const viaModule = { module: { select: { stream: { select: { programId: true } } } } } as const;
/** Entity name (as passed to audit) -> program and reference of the record. */
const RESOLVE: Record<string, Lookup> = {
  Program: async (id) => ({ programId: id }),
  Task: async (id) => { const t = await db.task.findUnique({ where: { id }, select: { ref: true, ...viaModule } }); return t && { programId: t.module.stream.programId, ref: t.ref }; },
  Frd: async (id) => { const f = await db.frd.findUnique({ where: { id }, select: viaModule }); return f && { programId: f.module.stream.programId }; },
  Gap: async (id) => { const g = await db.gap.findUnique({ where: { id }, select: { gapCode: true, frd: { select: viaModule } } }); return g && { programId: g.frd.module.stream.programId, ref: g.gapCode }; },
  Dependency: async (id) => db.dependency.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  Risk: async (id) => db.risk.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  OpenItem: async (id) => db.openItem.findUnique({ where: { id }, select: { programId: true } }),
  Deliverable: async (id) => { const d = await db.deliverable.findUnique({ where: { id }, select: { programId: true, stream: { select: { programId: true } } } }); return d && { programId: d.programId ?? d.stream?.programId ?? null }; },
  Document: async (id) => db.document.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  Meeting: async (id) => db.meeting.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  Ticket: async (id) => db.ticket.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  ChangeRequest: async (id) => db.changeRequest.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  Milestone: async (id) => db.milestone.findUnique({ where: { id }, select: { programId: true, ref: true } }),
  ImportJob: async (id) => db.importJob.findUnique({ where: { id }, select: { programId: true } }),
};

export async function resolveProgram(entity?: string, entityId?: string) {
  const f = entity && entityId ? RESOLVE[entity] : undefined;
  if (!f) return null;
  try { return await f(entityId!); } catch { return null; }
}

// ---------------------------------------------------------------- reading
const RANK: Partial<Record<Role, number>> = { CEO: 5, CFO: 5, ADMIN: 5, PORTFOLIO_MGR: 4, PROGRAM_MGR: 3, DELIVERY_MGR: 2 };

type U = Parameters<typeof roleIn>[0];
export async function canSeeProjectLog(user: U, programId: string) {
  const role = roleIn(user, programId);
  if (!role) return false;
  const min = await getSetting(programId, "log.minRole");
  return (RANK[role] ?? 0) >= (RANK[min as Role] ?? 3);
}

/** Program ids whose log this user may read. */
export async function logPrograms(user: U & { focusProgramId?: string | null }) {
  const programs = await db.program.findMany({ where: user.focusProgramId ? { id: user.focusProgramId } : {}, select: { id: true } });
  const ok = await Promise.all(programs.map(async (p) => ((await canSeeProjectLog(user, p.id)) ? p.id : null)));
  return ok.filter((x): x is string => !!x);
}

export async function projectLog(programIds: string[], o: { since?: Date; take?: number; kind?: LogKind } = {}) {
  return db.auditLog.findMany({
    where: { programId: { in: programIds }, kind: o.kind ? o.kind : { not: null }, ...(o.since ? { at: { gte: o.since } } : {}) },
    orderBy: { at: "desc" }, take: o.take ?? 200,
    include: { user: { select: { name: true } } },
  });
}

/** One plain-text line: "Umar Shehzad Aslam updated task 2001-TSK-0042: status Not Started → Done". */
export function logLine(r: { action: string; ref: string | null; summary: string | null; user: { name: string } | null }) {
  const who = r.user?.name ?? "System";
  const what = r.summary ?? `${humanize(r.action)}${r.ref ? ` ${r.ref}` : ""}`;
  return `${who} ${what}`;
}

/** Called when a program is closed: removes only its Project Log rows. The program's own data stays. */
export async function purgeProjectLog(programId: string) {
  const r = await db.auditLog.deleteMany({ where: { programId, kind: { not: null } } });
  return r.count;
}
