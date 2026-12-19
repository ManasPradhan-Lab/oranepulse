"use server";
// Sign-in (auth note): password or emailed 6-digit code on one screen; password reset by code; Request Access.
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { testLoginsAllowed } from "@/lib/testLogin";
import { startSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { sendMail } from "@/lib/mail";
import { issueOtp, verifyOtp, OTP_MINUTES } from "@/lib/otp";
import { passwordProblem } from "@/lib/password";
import { ALL_ROLES, isCustomer, landingPath } from "@/lib/permissions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const safeNext = (s: string) => (s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "");
const q = (o: Record<string, string>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

const FAIL_WINDOW_MIN = 15;
const FAIL_LIMIT = 10;

/** Too many failed sign-ins for this email in the last 15 minutes. */
async function lockedOut(email: string) {
  const n = await db.auditLog.count({
    where: { action: { in: ["SIGN_IN_FAILED", "OTP_FAILED"] }, entity: "email", entityId: email, at: { gt: new Date(Date.now() - FAIL_WINDOW_MIN * 60_000) } },
  });
  return n >= FAIL_LIMIT;
}

export async function signIn(form: FormData) {
  const email = str(form, "email").toLowerCase();
  const next = safeNext(str(form, "next"));
  if (await lockedOut(email)) redirect(`/login?${q({ e: "locked", email, next })}`);
  const user = await db.user.findUnique({ where: { email } });
  const ok = !!user?.active && !!user.passwordHash && (await bcrypt.compare(str(form, "password"), user.passwordHash));
  if (!ok) {
    await audit("SIGN_IN_FAILED", { userId: user?.id, entity: "email", entityId: email });
    redirect(`/login?${q({ e: "bad", email, next })}`);
  }
  await startSession(user!, form.get("remember") === "on");
  await audit("SIGN_IN", { userId: user!.id, detail: { method: "password", remember: form.get("remember") === "on" } });
  redirect(next || landingPath(user!.orgRole));
}

/** Emails a code. Same answer whether or not the email exists, so the form cannot be used to find accounts. */
export async function sendCode(form: FormData) {
  const email = str(form, "email").toLowerCase();
  const purpose = str(form, "purpose") === "RESET" ? "RESET" : "LOGIN";
  const next = safeNext(str(form, "next"));
  const user = await db.user.findUnique({ where: { email } });
  if (user?.active && !(await lockedOut(email))) {
    const code = await issueOtp(user.id, purpose);
    await sendMail({
      to: email,
      subject: purpose === "RESET" ? "Your Orane Pulse password reset code" : "Your Orane Pulse sign-in code",
      text: `Your code is ${code}. It works once and expires in ${OTP_MINUTES} minutes.\nIf you did not ask for it, ignore this email.`,
    });
    await audit("OTP_SENT", { userId: user.id, detail: { purpose } });
  }
  redirect(purpose === "RESET" ? `/login/reset?${q({ email, sent: "1" })}` : `/login?${q({ email, sent: "1", next })}`);
}

export async function signInWithCode(form: FormData) {
  const email = str(form, "email").toLowerCase();
  const next = safeNext(str(form, "next"));
  if (await lockedOut(email)) redirect(`/login?${q({ e: "locked", email, sent: "1", next })}`);
  const user = await db.user.findUnique({ where: { email } });
  const ok = !!user?.active && (await verifyOtp(user.id, "LOGIN", str(form, "code")));
  if (!ok) {
    await audit("OTP_FAILED", { userId: user?.id, entity: "email", entityId: email });
    redirect(`/login?${q({ e: "code", email, sent: "1", next })}`);
  }
  await startSession(user!, form.get("remember") === "on");
  await audit("SIGN_IN", { userId: user!.id, detail: { method: "otp", remember: form.get("remember") === "on" } });
  redirect(next || landingPath(user!.orgRole));
}

/** One sign-in screen (Manas, 19 Dec): the Sign In button (and the Enter key) uses whatever was typed.
 *  Password typed: password sign-in. Else a code typed: code sign-in. Else ask for one of them. */
export async function signInAuto(form: FormData) {
  if (str(form, "password")) return signIn(form);
  if (str(form, "code")) return signInWithCode(form);
  redirect(`/login?${q({ e: "empty", email: str(form, "email").toLowerCase(), next: safeNext(str(form, "next")) })}`);
}

/** Code + new password. Signs out every other session (sessionVersion bump), then signs in here. */
export async function resetPassword(form: FormData) {
  const email = str(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  const problem = passwordProblem(password);
  if (problem) redirect(`/login/reset?${q({ email, sent: "1", e: problem })}`);
  if (password !== String(form.get("confirm") ?? "")) redirect(`/login/reset?${q({ email, sent: "1", e: "The two passwords do not match." })}`);
  const user = await db.user.findUnique({ where: { email } });
  const ok = !!user?.active && !(await lockedOut(email)) && (await verifyOtp(user.id, "RESET", str(form, "code")));
  if (!ok) {
    await audit("OTP_FAILED", { userId: user?.id, entity: "email", entityId: email });
    redirect(`/login/reset?${q({ email, sent: "1", e: "That code is not right or has expired." })}`);
  }
  const updated = await db.user.update({
    where: { id: user!.id },
    data: { passwordHash: await bcrypt.hash(password, 10), sessionVersion: { increment: 1 } },
  });
  await audit("PASSWORD_RESET", { userId: user!.id });
  await startSession(updated);
  redirect(landingPath(updated.orgRole));
}

const SIDES = ["ORANE", "CUSTOMER", "CONTRACTOR"] as const;

export async function requestAccess(form: FormData) {
  const name = str(form, "name");
  const email = str(form, "email").toLowerCase();
  const side = SIDES.find((s) => s === str(form, "side")) ?? "ORANE";
  const roleWanted = ALL_ROLES.find((r) => r === str(form, "role")) as Role | undefined;
  // Typed, not picked from a list: the public form must not reveal which programs and customers exist.
  const programText = str(form, "program").toUpperCase();
  const back = (e: string): never => redirect(`/request-access?${q({ e, name, email })}`);
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) back("Enter your name and a work email.");
  if (!roleWanted || !programText) return back("Enter the program code and choose a role.");
  if ((side === "CUSTOMER") !== isCustomer(roleWanted)) back("Customer staff can only ask for customer roles, and Orane staff only for Orane roles.");
  if (side === "CONTRACTOR" && roleWanted !== "CONTRACTOR") back("Contractors ask for the Contractor role.");
  const program = await db.program.findFirst({
    where: { OR: [{ code: programText }, ...(/^\d{4}$/.test(programText) ? [{ number: Number(programText) }] : [])] },
  });
  // Unknown codes are still recorded (programId null) and go to Admin; the answer is the same either way.
  const programId = program?.id ?? null;
  const dup = await db.accessRequest.findFirst({ where: { email, programId, status: "PENDING" } });
  if (!dup) {
    const reason = [programId ? "" : `Program typed: ${programText}.`, str(form, "reason")].filter(Boolean).join(" ").slice(0, 1000);
    const r = await db.accessRequest.create({ data: { name, email, side, roleWanted, programId, reason } });
    await audit("ACCESS_REQUESTED", { entity: "AccessRequest", entityId: r.id, detail: { email, roleWanted, programId } });
  }
  redirect("/request-access?sent=1");
}

/** Test sign-in (Manas, 19 Dec): pick any user from a list, no password. Only when AUTH_TEST_LOGINS=true and the app is
 *  opened as localhost (src/lib/testLogin.ts); never set it on a hosted copy. Logged as SIGN_IN with method "test". */
export async function testSignIn(form: FormData) {
  if (!testLoginsAllowed((await headers()).get("host"))) redirect("/login");
  const user = await db.user.findUnique({ where: { id: str(form, "userId") } });
  if (!user?.active) redirect("/login?e=bad");
  await startSession(user!, false);
  await audit("SIGN_IN", { userId: user!.id, detail: { method: "test" } });
  redirect(landingPath(user!.orgRole));
}
