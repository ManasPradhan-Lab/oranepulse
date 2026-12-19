import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { EMAIL_COOKIE, readSession, sessionHours, signSession, SESSION_COOKIE } from "./session";
import { db } from "./db";
import { PROGRAM_COOKIE } from "./prefs";
import { canOpenProgram, roleIn, type Area, canView } from "./permissions";

/** The signed-in user, or a redirect to /login. Always re-read from the DB so a disabled user or reset password is out at once. */
export async function requireUser() {
  const jar = await cookies();
  const s = await readSession(jar.get(SESSION_COOKIE)?.value);
  if (!s) redirect("/login");
  const user = await db.user.findUnique({ where: { id: s.uid }, include: { memberships: true } });
  if (!user || !user.active || user.sessionVersion !== s.sv) redirect("/login");
  // Top-bar program switcher: a chosen program the user may open narrows programScope() to it; else All Programs.
  const code = jar.get(PROGRAM_COOKIE)?.value;
  const focus = code ? await db.program.findUnique({ where: { code }, select: { id: true, code: true } }) : null;
  const ok = focus && canOpenProgram(user, focus.id);
  // Closed programs drop out of programScope() unless picked in the switcher (Manas 19 Dec).
  const all = await db.program.findMany({ select: { id: true, closedAt: true } });
  const closedProgramIds = all.filter((p) => p.closedAt).map((p) => p.id);
  const openProgramIds = all.filter((p) => !p.closedAt).map((p) => p.id);
  return { ...user, focusProgramId: ok ? focus.id : null, focusProgramCode: ok ? focus.code : null, closedProgramIds, openProgramIds };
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

export async function startSession(user: { id: string; name: string; email: string; orgRole: Role; sessionVersion: number }, remember = false) {
  const hours = sessionHours(remember);
  const token = await signSession({ uid: user.id, name: user.name, role: user.orgRole, sv: user.sessionVersion }, hours);
  const jar = await cookies();
  const secure = process.env.COOKIE_SECURE === "true";
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * hours, secure });
  // Remember me: keep the email for next time on this device (the browser's password manager keeps the password).
  if (remember) jar.set(EMAIL_COOKIE, user.email, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365, secure });
  else jar.delete(EMAIL_COOKIE);
}
