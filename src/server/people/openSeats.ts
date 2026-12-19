// Open positions (Manas, 19 Dec): rows like "Open Position" in an imported plan are vacancies, not people.
// They never become Resources; each one becomes an open Resource Request (REQ) on the program, in HR › Requests.
import type { Prisma, PrismaClient } from "@prisma/client";
import { nextRef } from "../../lib/refs";

type Tx = Prisma.TransactionClient | PrismaClient;

/** Every request made from an open-position row starts with this, so a re-import can count what it already raised. */
export const SEAT_REASON = "Open position from the imported plan";

export type Seat = { designation?: string | null; pct?: number | null; module?: string | null };

/** Groups seats by designation (blank = "Consultant"). Pure, for tests. */
export function groupSeats(seats: Seat[]): Map<string, Seat[]> {
  const by = new Map<string, Seat[]>();
  for (const s of seats) {
    const d = s.designation?.trim() || "Consultant";
    by.set(d, [...(by.get(d) ?? []), s]);
  }
  return by;
}

/**
 * Makes sure the program has one Resource Request per open seat. Idempotent: for each designation it counts the requests
 * already raised this way (any status, so a cancelled or filled one is not raised again) and creates only the missing ones.
 * Returns the new REQ refs.
 */
export async function ensureOpenSeats(tx: Tx, programId: string, seats: Seat[], raisedById?: string | null): Promise<string[]> {
  const made: string[] = [];
  for (const [designation, list] of groupSeats(seats)) {
    const have = await tx.resourceRequest.count({ where: { programId, designation, reason: { startsWith: SEAT_REASON } } });
    for (const s of list.slice(have)) {
      const ref = await nextRef(tx, programId, "REQ");
      const pct = s.pct != null && s.pct > 0 && s.pct <= 100 ? s.pct : 100;
      await tx.resourceRequest.create({
        data: { ref, programId, type: "NEW", designation, pct, reason: `${SEAT_REASON}${s.module ? ` (module ${s.module})` : ""}.`, raisedById: raisedById ?? null },
      });
      made.push(ref);
    }
  }
  return made;
}
