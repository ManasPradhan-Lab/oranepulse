import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { isCustomer, programScope } from "@/lib/permissions";
import { meetingRights } from "./access";

/** Every meeting the user may see, newest first, with rights attached. Optional program filter and text search. */
export async function visibleMeetings(user: CurrentUser, f: { programId?: string; q?: string } = {}) {
  const scope = programScope(user);
  const programWhere = scope === "ALL" ? {} : { programId: { in: scope } };
  const ors = [programWhere, ...(isCustomer(user.orgRole) ? [] : [{ programId: null }])];
  const q = f.q?.trim();
  const rows = await db.meeting.findMany({
    where: {
      AND: [
        { OR: ors },
        f.programId ? { programId: f.programId === "GEN" ? null : f.programId } : {},
        q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { notes: { contains: q, mode: "insensitive" } }, { ref: { contains: q, mode: "insensitive" } }, { tags: { has: q } }, { moduleCodes: { has: q.toUpperCase() } }] } : {},
      ],
    },
    include: { actions: true, attendees: true },
    orderBy: { start: "desc" },
    take: 500,
  });
  return rows.map((m) => ({ ...m, rights: meetingRights(user, m) })).filter((m) => m.rights.view);
}

export type VisibleMeeting = Awaited<ReturnType<typeof visibleMeetings>>[number];

/** People who can be invited: members of the program plus org-wide staff; General = every active internal user. */
export async function inviteCandidates(programId: string | null) {
  const users = await db.user.findMany({
    where: { active: true, ...(programId ? { OR: [{ memberships: { some: { programId } } }, { orgRole: { in: ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR"] } }] } : { NOT: { orgRole: { in: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE"] } } }) },
    select: { id: true, name: true, email: true, orgRole: true },
    orderBy: { name: "asc" },
  });
  return users;
}
