import type { Role } from "@prisma/client";
import { roleIn } from "@/lib/permissions";

type U = { orgRole: Role; memberships: { programId: string; role: Role }[] };

/** The role a user decides an access request with: Admin anywhere, otherwise their role in the request's program. */
export function deciderRole(user: U, programId: string | null): Role | null {
  if (user.orgRole === "ADMIN") return "ADMIN";
  return programId ? roleIn(user, programId) : null;
}
