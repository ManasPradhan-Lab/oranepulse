import "server-only";
// Permanent user delete (Manas 19 Dec): "if the user is already assigned to any project, the record will be removed with blank field".
// Their records stay; every place that names them goes blank. Only things that belong to them alone are removed
// (sign-in codes, push tokens, favorites, private views, personal vault, notes, inbox). The audit trail stays.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { BLANK_ON_DELETE, PERSONAL_ON_DELETE } from "@/lib/userRefs";

type Tx = Prisma.TransactionClient;
type Delegate = { updateMany(a: unknown): Promise<{ count: number }>; deleteMany(a: unknown): Promise<{ count: number }>; count(a: unknown): Promise<number> };
const model = (tx: Tx | typeof db, m: string) => (tx as unknown as Record<string, Delegate>)[m[0].toLowerCase() + m.slice(1)];

/** What deleting would touch, for the confirmation: program roles, tasks, and every other record that names them. */
export async function deleteImpact(userId: string) {
  const [memberships, owned, coOwned, assigned, resource] = await Promise.all([
    db.membership.findMany({ where: { userId }, include: { program: { select: { code: true } } } }),
    db.task.count({ where: { ownerId: userId } }),
    db.task.count({ where: { coOwnerId: userId } }),
    db.taskAssignee.count({ where: { userId } }),
    db.resource.findUnique({ where: { userId }, select: { name: true } }),
  ]);
  let other = 0;
  for (const [m, f] of BLANK_ON_DELETE) if (!["Task.ownerId", "Task.coOwnerId"].includes(`${m}.${f}`)) other += await model(db, m).count({ where: { [f]: userId } });
  return { programs: memberships.map((m) => m.program.code), tasksOwned: owned, tasksCoOwned: coOwned, taskAssignments: assigned, resource: resource?.name ?? null, otherReferences: other };
}

export async function deleteUserEverywhere(userId: string, byAdminId: string) {
  return db.$transaction(async (tx) => {
    // Past work keeps their name (Manas 19 Dec): tasks they owned keep it as the typed owner name once the link goes.
    const me = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (me) await tx.task.updateMany({ where: { ownerId: userId, OR: [{ ownerName: null }, { ownerName: "" }] }, data: { ownerName: me.name } });
    const blanked: Record<string, number> = {};
    for (const [m, f] of BLANK_ON_DELETE) {
      const { count } = await model(tx, m).updateMany({ where: { [f]: userId }, data: { [f]: null } });
      if (count) blanked[`${m}.${f}`] = count;
    }
    // Shared saved views and import history are kept for everyone else: they move to the Admin who deleted the user.
    await tx.gridView.updateMany({ where: { ownerId: userId, shared: true }, data: { ownerId: byAdminId } });
    const imports = await tx.importJob.updateMany({ where: { createdById: userId }, data: { createdById: byAdminId } });
    const removed: Record<string, number> = {};
    for (const [m, f] of PERSONAL_ON_DELETE) {
      const { count } = await model(tx, m).deleteMany({ where: { [f]: userId } });
      if (count) removed[`${m}.${f}`] = count;
    }
    // Foreign keys do the rest: program roles, favorites, codes, push tokens and task assignments go; tasks, tickets,
    // documents, gaps and the linked resource keep their record with the name blank; audit rows stay.
    await tx.user.delete({ where: { id: userId } });
    return { blanked, removed, importsMoved: imports.count };
  }, { timeout: 30_000 });
}
