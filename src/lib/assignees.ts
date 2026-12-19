// Several assignees on one task (Manas, 18 Dec). Owner text "Umar / Sugandha", "A, B & C" or "A and B" names
// everyone; the first is the lead (Task.ownerId), all of them are TaskAssignee rows. One task, one update for all.

/** Names in an owner cell, in order, without duplicates. */
export function splitOwners(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const n of text.split(/\s*(?:\/|,|&|;|\+)\s*|\s+and\s+/i).map((x) => x.trim()).filter(Boolean))
    if (!out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  return out;
}

/** Prisma filter: tasks this user leads, co-owns or is assigned to. */
export const assignedTo = (userId: string) => ({ OR: [{ ownerId: userId }, { coOwnerId: userId }, { assignees: { some: { userId } } }] });

/** Whether the user is on the task (lead, co-owner or assignee). */
export const isOnTask = (t: { ownerId: string | null; coOwnerId: string | null; assignees?: { userId: string }[] }, userId: string) =>
  t.ownerId === userId || t.coOwnerId === userId || !!t.assignees?.some((a) => a.userId === userId);

/** The owner text a task shows (grid, export): every name when several are assigned, else the lead's account name. */
export const ownerShown = (ownerName: string | null, leadName: string | null | undefined) =>
  (splitOwners(ownerName).length > 1 ? ownerName : leadName ?? ownerName) ?? null;
