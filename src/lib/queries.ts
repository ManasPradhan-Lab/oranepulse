import "server-only";
import { db } from "./db";
import { accessScope, programScope } from "./permissions";
import type { CurrentUser } from "./auth";

const include = { portfolio: true, customer: true, streams: { include: { modules: { include: { tasks: true } } } } } as const;

/** Programs the screens list: follows the top-bar switcher and leaves closed programs out (unless one is picked). */
export async function visiblePrograms(user: CurrentUser) {
  const scope = programScope(user);
  return db.program.findMany({ where: scope === "ALL" ? {} : { id: { in: scope } }, include, orderBy: { number: "asc" } });
}

/** Closed programs the user may open, newest closure first: the bottom section of /programs, the only way back to them. */
export async function closedPrograms(user: CurrentUser) {
  const scope = accessScope(user);
  return db.program.findMany({
    where: { closedAt: { not: null }, ...(scope === "ALL" ? {} : { id: { in: scope } }) },
    include, orderBy: [{ closedAt: "desc" }, { number: "asc" }],
  });
}
