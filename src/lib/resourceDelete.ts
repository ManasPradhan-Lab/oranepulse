// Delete a resource completely (Manas 19 Dec): "Admin can delete a resource completely if there is no ACTIVE allocation
// or, with a confirmation." Pure rules here; the delete itself is src/server/people/deleteResource.ts.

export type AllocLite = { pct: number; program: { code: string; name?: string | null; closedAt?: Date | string | null } };

/** An allocation is active while it has a share above 0% on a program that is not closed. */
export const isActiveAllocation = (a: AllocLite) => a.pct > 0 && !a.program.closedAt;

export const activeAllocations = <T extends AllocLite>(allocs: T[]) => allocs.filter(isActiveAllocation);

/** Why the delete must stop, or null. Active allocations need the extra confirmation; the rest is Admin-only safety. */
export function resourceDeleteBlock(o: {
  actorIsAdmin: boolean; selfDelete: boolean; lastAdmin: boolean; activeCount: number; confirmedAllocations: boolean;
}): { message: string; needAllocationConfirm?: boolean } | null {
  if (!o.actorIsAdmin) return { message: "Only Admin can delete a resource." };
  if (o.selfDelete) return { message: "You cannot delete your own resource record." };
  if (o.lastAdmin) return { message: "This resource is the last active Admin." };
  if (o.activeCount > 0 && !o.confirmedAllocations)
    return { message: `This resource has ${o.activeCount} active allocation${o.activeCount === 1 ? "" : "s"}. Confirm to remove ${o.activeCount === 1 ? "it" : "them"} and delete.`, needAllocationConfirm: true };
  return null;
}
