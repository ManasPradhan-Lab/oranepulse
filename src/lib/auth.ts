import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { readSession, signSession, SESSION_COOKIE, SESSION_HOURS } from "./session";
import { db } from "./db";
import { canOpenProgram, roleIn, type Area, canView } from "./permissions";

/** The signed-in user, or a redirect to /login. Always re-read from the DB so a disabled user or reset password is out at once. */
export async function requireUser() {
  const s = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s) redirect("/login");
  const user = await db.user.findUnique({ where: { id: s.uid }, include: { memberships: true } });
  if (!user || !user.active || user.sessionVersion !== s.sv) redirect("/login");
  return user;
}
export type CurrentUser = Awaited<ReturnType<typeof requireUser>>;

/** The user's role inside a program, or a 404-style redirect when they have no access. */
export function requireProgramRole(user: CurrentUser, programId: string): Role {
  const r = canOpenProgram(user, programId) ? roleIn(user, programId) : null;
  if (!r) redirect("/programs?denied=1");
  return r;
}

/** Throws (for server actions) unless the user's role in the program can see the area. */
export function assertArea(user: CurrentUser, programId: string, area: Area): Role {
  const r = roleIn(user, programId);
  if (!r || !canView(r, area)) throw new Error("Not allowed");
  return r;
}

export async function startSession(user: { id: string; name: string; orgRole: Role; sessionVersion: number }) {
  const token = await signSession({ uid: user.id, name: user.name, role: user.orgRole, sv: user.sessionVersion });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * SESSION_HOURS,
    secure: process.env.COOKIE_SECURE === "true",
  });
}
