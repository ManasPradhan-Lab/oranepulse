import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSession, SESSION_COOKIE } from "./session";
import { db } from "./db";

/** The signed-in user, or a redirect to /login. Always re-read from the DB so a disabled user is out at once. */
export async function requireUser() {
  const s = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s) redirect("/login");
  const user = await db.user.findUnique({ where: { id: s.uid }, include: { memberships: true } });
  if (!user || !user.active) redirect("/login");
  return user;
}
export type CurrentUser = Awaited<ReturnType<typeof requireUser>>;
