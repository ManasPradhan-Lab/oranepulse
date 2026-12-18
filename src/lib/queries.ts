import "server-only";
import { db } from "./db";
import { programScope } from "./permissions";
import type { CurrentUser } from "./auth";

export async function visiblePrograms(user: CurrentUser) {
  const scope = programScope(user);
  return db.program.findMany({
    where: scope === "ALL" ? {} : { id: { in: scope } },
    include: { portfolio: true, customer: true, streams: { include: { modules: { include: { tasks: true } } } } },
    orderBy: { number: "asc" },
  });
}
