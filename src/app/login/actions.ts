"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { signSession, SESSION_COOKIE } from "@/lib/session";

const safeNext = (n: FormDataEntryValue | null) => {
  const s = typeof n === "string" ? n : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
};

export async function signIn(form: FormData) {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const next = safeNext(form.get("next"));
  const user = await db.user.findUnique({ where: { email } });
  const ok = !!user?.active && !!user.passwordHash && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) redirect(`/login?e=1&next=${encodeURIComponent(next)}`);
  const token = await signSession({ uid: user!.id, name: user!.name, role: user!.orgRole });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12,
    secure: process.env.COOKIE_SECURE === "true",
  });
  redirect(next);
}
