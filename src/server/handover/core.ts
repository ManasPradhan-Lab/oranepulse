import "server-only";
// Responsibility Handover, server side: work out what moves from one person to another and move it in one
// transaction, logged per program (Project Log), on both people's history and in the audit. Rules: src/lib/handover.ts.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { splitOwners } from "@/lib/assignees";
import { ROLE_LABEL } from "@/lib/permissions";
import { OPEN as ticketOpen } from "@/server/ams/tickets";
import { countLine, isLeavingStatus, mayHandOverIn, namesPerson, swapName, type HandoverItem, type HandoverKind, type HandoverPart, type HandoverRights } from "@/lib/handover";

type Tx = Prisma.TransactionClient;
/** Records whose status text means they are finished (risks, open items). */
const CLOSED = /^(closed|done|resolved|complete(d)?|cancel(l)?ed)$/i;
const GAP_DONE = ["SIGNED_OFF", "DOCS_DONE"];

export type Person = { resourceId: string | null; userId: string | null; name: string };
export type HandoverPlan = {
  from: Person; to: Person & { userId: string };
  items: HandoverItem[];
  /** Open items in programs this user may not hand over: they stay where they are. */
  outside: { programId: string; label: string; count: number }[];
  completedTasks: number;
  programs: Record<string, string>;
};

/** A person by resource id, else by user id (Admin › Users works with accounts). */
export async function findPerson(key: { resourceId?: string | null; userId?: string | null }): Promise<Person | null> {
  if (key.resourceId) {
    const r = await db.resource.findUnique({ where: { id: key.resourceId }, select: { id: true, name: true, userId: true } });
    return r ? { resourceId: r.id, userId: r.userId, name: r.name } : null;
  }
  if (key.userId) {
    const u = await db.user.findUnique({ where: { id: key.userId }, select: { id: true, name: true, resource: { select: { id: true } } } });
    return u ? { resourceId: u.resource?.id ?? null, userId: u.id, name: u.name } : null;
  }
  return null;
}

/** People who can take over work: they have an active login and are not leaving. */
export async function replacementCandidates(exclude: Person | null) {
  const rows = await db.resource.findMany({
    where: { userId: { not: null }, user: { active: true }, status: { notIn: ["RESIGNED", "EXITED"] }, ...(exclude?.resourceId ? { id: { not: exclude.resourceId } } : {}) },
    select: { id: true, name: true, designation: true, userId: true, user: { select: { orgRole: true } }, allocations: { select: { program: { select: { code: true } } } } },
    orderBy: { name: "asc" },
  });
  return rows
    .filter((r) => r.userId !== exclude?.userId && !r.user?.orgRole.startsWith("CUST_"))
    .map((r) => ({ id: r.id, name: r.name, label: [r.name, r.designation, r.allocations.map((a) => a.program.code).join(", ")].filter(Boolean).join(" · ") }));
}

async function programLabels() {
  const ps = await db.program.findMany({ select: { id: true, number: true, code: true, closedAt: true } });
  return { labels: Object.fromEntries(ps.map((p) => [p.id, `${p.number} · ${p.code}`])), closed: new Set(ps.filter((p) => p.closedAt).map((p) => p.id)) };
}

/**
 * Everything open that `from` holds. In scope = programs the user may hand over (and `programId` when one is picked).
 * People they manage belong to no program, so they move only in an all-programs handover by Admin or Portfolio Manager.
 */
export async function planHandover(from: Person, to: Person & { userId: string }, rights: HandoverRights, programId?: string | null): Promise<HandoverPlan> {
  const { labels: programs, closed } = await programLabels();
  const inScope = (pid: string | null) => mayHandOverIn(rights, pid) && (!programId || pid === programId);
  const uid = from.userId;
  const name = from.name;
  const nameLike = { contains: name.trim(), mode: "insensitive" as const };
  const items: HandoverItem[] = [];
  const outside = new Map<string, number>();
  const add = (kind: HandoverKind, id: string, label: string, parts: HandoverPart[], pid: string | null, status?: string) => {
    // A closed program's work is finished with the program (Manas 19 Dec): it never moves and never needs a replacement.
    if (!parts.length || (pid && closed.has(pid))) return;
    if (inScope(pid)) items.push({ kind, id, label, parts, programId: pid, status });
    else if (pid && (!programId || pid === programId)) outside.set(pid, (outside.get(pid) ?? 0) + 1);
  };

  // Tasks: lead, co-owner, assignee, or named in the typed owner cell.
  const taskWho: Prisma.TaskWhereInput = { OR: [...(uid ? [{ ownerId: uid }, { coOwnerId: uid }, { assignees: { some: { userId: uid } } }] : []), { ownerName: nameLike }] };
  const tasks = await db.task.findMany({
    where: { status: { not: "COMPLETE" }, ...taskWho },
    select: { id: true, ref: true, title: true, status: true, ownerId: true, coOwnerId: true, ownerName: true, assignees: { select: { userId: true } }, module: { select: { stream: { select: { programId: true } } } } },
    orderBy: [{ ref: "asc" }],
  });
  for (const t of tasks) {
    const parts: HandoverPart[] = [];
    if (uid && t.ownerId === uid) parts.push("Owner");
    if (uid && t.coOwnerId === uid) parts.push("Co-owner");
    if (uid && t.ownerId !== uid && t.assignees.some((a) => a.userId === uid)) parts.push("Assignee");
    if (!parts.length && namesPerson(t.ownerName, name)) parts.push("Owner (Typed Name)");
    add("TASK", t.id, `${t.ref ?? ""} ${t.title}`.trim(), parts, t.module.stream.programId, t.status.replace("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
  }
  const completedTasks = await db.task.count({ where: { status: "COMPLETE", ...taskWho } });

  if (uid) {
    for (const m of await db.module.findMany({ where: { leadId: uid }, select: { id: true, code: true, name: true, stream: { select: { programId: true } } } }))
      add("MODULE", m.id, `Module ${m.code} ${m.name}`, ["Module Lead"], m.stream.programId);
    for (const a of await db.meetingAction.findMany({ where: { ownerId: uid, done: false }, select: { id: true, title: true, meeting: { select: { title: true, programId: true } } } }))
      add("ACTION", a.id, `${a.title} (${a.meeting.title})`, ["Action Owner"], a.meeting.programId, "Open");
    for (const t of await db.ticket.findMany({ where: { assigneeId: uid }, select: { id: true, ref: true, subject: true, status: true, programId: true } }))
      if (ticketOpen(t.status)) add("TICKET", t.id, `${t.ref} ${t.subject}`, ["Ticket Assignee"], t.programId, t.status.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
  }
  for (const d of await db.dependency.findMany({
    where: { status: "OPEN", OR: [...(uid ? [{ ownerId: uid }] : []), { owner: nameLike }, { internalOwner: nameLike }] },
    select: { id: true, ref: true, description: true, ownerId: true, owner: true, internalOwner: true, programId: true },
  }))
    if ((uid && d.ownerId === uid) || namesPerson(d.owner, name) || namesPerson(d.internalOwner, name))
      add("DEPENDENCY", d.id, `${d.ref ?? ""} ${d.description ?? ""}`.trim(), ["Dependency Owner"], d.programId, "Open");
  for (const r of await db.risk.findMany({ where: { ownerName: nameLike }, select: { id: true, ref: true, title: true, status: true, ownerName: true, programId: true } }))
    if (!CLOSED.test(r.status) && namesPerson(r.ownerName, name)) add("RISK", r.id, `${r.ref ?? ""} ${r.title}`.trim(), ["Risk Owner"], r.programId, r.status);
  for (const g of await db.gap.findMany({ where: { owner: nameLike, stage: { notIn: GAP_DONE } }, select: { id: true, gapCode: true, title: true, owner: true, frd: { select: { module: { select: { stream: { select: { programId: true } } } } } } } }))
    if (namesPerson(g.owner, name)) add("GAP", g.id, `${g.gapCode} ${g.title}`, ["Gap Owner"], g.frd.module.stream.programId);
  for (const o of await db.openItem.findMany({ where: { owner: nameLike }, select: { id: true, ref: true, title: true, status: true, owner: true, programId: true } }))
    if (!CLOSED.test(o.status) && namesPerson(o.owner, name)) add("OPEN_ITEM", o.id, `${o.ref ?? ""} ${o.title}`.trim(), ["Open Item Owner"], o.programId, o.status);

  if (uid && rights.all && !programId)
    for (const r of await db.resource.findMany({ where: { managerId: uid, id: { not: to.resourceId ?? "" } }, select: { id: true, name: true, status: true } }))
      if (r.status !== "EXITED") items.push({ kind: "REPORT", id: r.id, label: r.name, parts: ["People Manager"], programId: null });

  // Program roles: the replacement joins the programs where work moves, with the leaver's role, unless already a member.
  if (uid) {
    const theirs = await db.membership.findMany({ where: { userId: uid }, select: { programId: true, role: true } });
    const mine = new Set((await db.membership.findMany({ where: { userId: to.userId }, select: { programId: true } })).map((m) => m.programId));
    const busy = new Set(items.map((i) => i.programId));
    for (const m of theirs)
      if (inScope(m.programId) && !mine.has(m.programId) && busy.has(m.programId))
        items.push({ kind: "ROLE", id: m.programId, label: `${programs[m.programId] ?? m.programId}: ${ROLE_LABEL[m.role]}`, parts: ["Program Role"], programId: m.programId, status: m.role });
  }

  return {
    from, to, items, completedTasks, programs,
    outside: [...outside].map(([pid, count]) => ({ programId: pid, label: programs[pid] ?? pid, count })),
  };
}

const key = (i: Pick<HandoverItem, "kind" | "id">) => `${i.kind}:${i.id}`;

/** Moves the planned items (less any the user unticked) in one transaction, then logs. Returns a plain summary. */
export async function applyHandover(plan: HandoverPlan, byUserId: string, opts: { exclude?: string[]; reason?: string; via: string }) {
  const skip = new Set(opts.exclude ?? []);
  const items = plan.items.filter((i) => !skip.has(key(i)));
  const { from, to } = plan;
  const fromUid = from.userId;
  await db.$transaction(async (tx: Tx) => {
    for (const i of items) {
      switch (i.kind) {
        case "TASK": {
          const t = await tx.task.findUnique({ where: { id: i.id }, select: { ownerId: true, coOwnerId: true, ownerName: true, assignees: { select: { userId: true } } } });
          if (!t) break;
          const data: Prisma.TaskUncheckedUpdateInput = {};
          let ownerId = t.ownerId;
          if (fromUid && t.ownerId === fromUid) ownerId = to.userId;
          else if (!t.ownerId && splitOwners(t.ownerName).length === 1 && namesPerson(t.ownerName, from.name)) ownerId = to.userId;
          if (ownerId !== t.ownerId) data.ownerId = ownerId;
          if (fromUid && t.coOwnerId === fromUid) data.coOwnerId = ownerId === to.userId ? null : to.userId;
          const nm = swapName(t.ownerName, from.name, to.name);
          if (nm !== t.ownerName) data.ownerName = nm;
          if (Object.keys(data).length) await tx.task.update({ where: { id: i.id }, data });
          const wasOn = fromUid && t.assignees.some((a) => a.userId === fromUid);
          if (wasOn) await tx.taskAssignee.delete({ where: { taskId_userId: { taskId: i.id, userId: fromUid! } } });
          if (wasOn || ownerId === to.userId) await tx.taskAssignee.upsert({ where: { taskId_userId: { taskId: i.id, userId: to.userId } }, update: {}, create: { taskId: i.id, userId: to.userId } });
          break;
        }
        case "MODULE": await tx.module.update({ where: { id: i.id }, data: { leadId: to.userId } }); break;
        case "ACTION": await tx.meetingAction.update({ where: { id: i.id }, data: { ownerId: to.userId } }); break;
        case "TICKET": await tx.ticket.update({ where: { id: i.id }, data: { assigneeId: to.userId } }); break;
        case "DEPENDENCY": {
          const d = await tx.dependency.findUnique({ where: { id: i.id }, select: { ownerId: true, owner: true, internalOwner: true } });
          if (!d) break;
          await tx.dependency.update({ where: { id: i.id }, data: { ownerId: fromUid && d.ownerId === fromUid ? to.userId : d.ownerId, owner: swapName(d.owner, from.name, to.name), internalOwner: swapName(d.internalOwner, from.name, to.name) } });
          break;
        }
        case "RISK": { const r = await tx.risk.findUnique({ where: { id: i.id }, select: { ownerName: true } }); if (r) await tx.risk.update({ where: { id: i.id }, data: { ownerName: swapName(r.ownerName, from.name, to.name) } }); break; }
        case "GAP": { const g = await tx.gap.findUnique({ where: { id: i.id }, select: { owner: true } }); if (g) await tx.gap.update({ where: { id: i.id }, data: { owner: swapName(g.owner, from.name, to.name) } }); break; }
        case "OPEN_ITEM": { const o = await tx.openItem.findUnique({ where: { id: i.id }, select: { owner: true } }); if (o) await tx.openItem.update({ where: { id: i.id }, data: { owner: swapName(o.owner, from.name, to.name) } }); break; }
        case "REPORT": await tx.resource.update({ where: { id: i.id }, data: { managerId: to.userId } }); break;
        case "ROLE": await tx.membership.upsert({ where: { userId_programId: { userId: to.userId, programId: i.programId! } }, update: {}, create: { userId: to.userId, programId: i.programId!, role: i.status as never } }); break;
      }
    }
    const line = `${countLine(items) || "nothing open"}`;
    if (from.resourceId) await tx.staffLog.create({ data: { resourceId: from.resourceId, byId: byUserId, what: `Handed over to ${to.name} (${opts.via}): ${line}${opts.reason ? `. Reason: ${opts.reason}` : ""}` } });
    if (to.resourceId) await tx.staffLog.create({ data: { resourceId: to.resourceId, byId: byUserId, what: `Took over from ${from.name} (${opts.via}): ${line}` } });
  }, { timeout: 60_000 });

  // Project Log: one row per program, naming every moved record.
  const byProg = new Map<string | null, HandoverItem[]>();
  for (const i of items) byProg.set(i.programId, [...(byProg.get(i.programId) ?? []), i]);
  for (const [pid, xs] of byProg) {
    await audit("RESPONSIBILITY_HANDOVER", {
      userId: byUserId, entity: pid ? "Program" : "Resource", entityId: pid ?? from.resourceId ?? undefined, programId: pid,
      summary: `handed over ${countLine(xs)} from ${from.name} to ${to.name}${opts.reason ? ` (${opts.reason})` : ""}`.slice(0, 1000),
      detail: { from: from.name, fromResourceId: from.resourceId, to: to.name, toResourceId: to.resourceId, via: opts.via, reason: opts.reason ?? null, items: xs.map((x) => ({ kind: x.kind, id: x.id, label: x.label, parts: x.parts })) },
    });
  }
  return { moved: items.length, line: countLine(items), outside: plan.outside.reduce((s, o) => s + o.count, 0) };
}

/** The replacement as a Person with a login, or an error message. */
export async function loadReplacement(resourceId: string | null | undefined, from: Person): Promise<{ to?: Person & { userId: string }; error?: string }> {
  if (!resourceId) return { error: "Pick the replacement resource." };
  const r = await db.resource.findUnique({ where: { id: resourceId }, select: { id: true, name: true, userId: true, status: true, user: { select: { active: true } } } });
  if (!r) return { error: "That replacement no longer exists." };
  if (r.id === from.resourceId || (r.userId && r.userId === from.userId)) return { error: "The replacement must be someone else." };
  if (!r.userId || !r.user?.active) return { error: `${r.name} has no active Pulse login. Add their email first (Admin › Resource Contacts).` };
  if (isLeavingStatus(r.status)) return { error: `${r.name} is leaving too. Pick someone who is staying.` };
  return { to: { resourceId: r.id, userId: r.userId, name: r.name } };
}

/** Plain summary for the pop-up: per program, what moves. */
export function summarize(plan: HandoverPlan) {
  const groups = new Map<string, HandoverItem[]>();
  for (const i of plan.items) groups.set(i.programId ?? "", [...(groups.get(i.programId ?? "") ?? []), i]);
  return [...groups].map(([pid, xs]) => ({ programId: pid || null, label: pid ? plan.programs[pid] ?? pid : "Across Pulse", line: countLine(xs) }));
}

/**
 * Leaving flows (Resigned / Exited, login Inactive, delete): the replacement is required while the person holds open
 * work. Whoever may make that change hands over in their reach: Admin, Portfolio Manager and Head of HR everywhere,
 * a Program or Delivery Manager in their programs. Open work in other programs stays and is reported back.
 */
export async function handoverBeforeLeaving(
  actor: { id: string; orgRole: import("@prisma/client").Role; memberships: { programId: string; role: import("@prisma/client").Role }[] },
  from: Person, replacementResourceId: string | null | undefined, via: string,
): Promise<{ error?: string; note: string }> {
  const rights = rightsForLeaving(actor);
  const stand = { resourceId: null, userId: "__none__", name: "the replacement" };
  if (!replacementResourceId) {
    const plan = await planHandover(from, stand, rights);
    const n = plan.items.filter((i) => i.kind !== "ROLE").length;
    if (n) return { error: `Who is the replacement resource? ${from.name} still has ${countLine(plan.items.filter((i) => i.kind !== "ROLE"))} open.`, note: "" };
    return { note: outsideNote(plan) };
  }
  const { to, error } = await loadReplacement(replacementResourceId, from);
  if (!to) return { error, note: "" };
  const plan = await planHandover(from, to, rights);
  if (!plan.items.length) return { note: outsideNote(plan) };
  const res = await applyHandover(plan, actor.id, { via });
  return { note: ` Handed over ${res.line} to ${to.name}.${outsideNote(plan)}` };
}
export function rightsForLeaving(actor: { orgRole: string; memberships: { programId: string; role: string }[] }): HandoverRights {
  if (["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(actor.orgRole)) return { all: true, programs: [] };
  return { all: false, programs: actor.memberships.filter((m) => ["ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR"].includes(m.role)).map((m) => m.programId) };
}
const outsideNote = (plan: HandoverPlan) => plan.outside.length ? ` Open work in ${plan.outside.map((o) => o.label).join(", ")} is outside your programs and stays until an Admin or Portfolio Manager hands it over.` : "";
