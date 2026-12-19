import Link from "next/link";
import { cookies, headers } from "next/headers";
import { testLoginsAllowed } from "@/lib/testLogin";
import { EMAIL_COOKIE, rememberDays } from "@/lib/session";
import { AuthCard } from "@/components/AuthCard";
import { signInAuto, sendCode, signInWithCode, testSignIn } from "./actions";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/permissions";

export const metadata = { title: "Sign In · Orane Pulse" };

type SP = { e?: string; next?: string; email?: string; sent?: string };
const ERR: Record<string, string> = {
  bad: "Email or password is not right.",
  code: "That code is not right or has expired. Check the latest email, or send a new code.",
  locked: "Too many tries. Wait 15 minutes, or reset your password.",
  empty: "Enter your password, or send an OTP and type the code.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { e, next = "", sent } = sp;
  // Remember me: the email comes back from this device's cookie; the browser's password manager fills the password.
  const saved = (await cookies()).get(EMAIL_COOKIE)?.value ?? "";
  const email = sp.email ?? saved;
  const days = rememberDays();
  // Test logins (AUTH_TEST_LOGINS=true, local testing only): every active user in a list, signs in without a password.
  const testUsers = testLoginsAllowed((await headers()).get("host"))
    ? await db.user.findMany({ where: { active: true }, select: { id: true, name: true, email: true, orgRole: true }, orderBy: [{ orgRole: "asc" }, { name: "asc" }] })
    : [];
  const remember = days > 0 && (
    <label className="check"><input type="checkbox" name="remember" defaultChecked={!!saved} /> Remember me on this device for {days} days</label>
  );
  return (
    <AuthCard title="Sign In to Delivery Hub">
      {testUsers.length > 0 && (
        <form action={testSignIn} className="test-login">
          <label>Test Login (no password)
            <select name="userId" required defaultValue="">
              <option value="" disabled>Pick a user…</option>
              {/* Admins first (Manas, 19 Dec), then one group per role. */}
              {[...new Set(testUsers.map((u) => u.orgRole))].sort((a, b) => (a === "ADMIN" ? -1 : b === "ADMIN" ? 1 : 0)).map((r) => (
                <optgroup key={r} label={ROLE_LABEL[r]}>
                  {testUsers.filter((u) => u.orgRole === r).map((u) => <option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <button className="btn primary" type="submit">Sign In As This User</button>
          <p className="small muted">Testing only. Turn off before hosting (AUTH_TEST_LOGINS).</p>
        </form>
      )}
      {e && <p className="err">{ERR[e] ?? ERR.bad}</p>}
      {sent && !e && <p className="ok-note small">If {email} has an account, a 6-digit OTP is on its way. It works once, for 10 minutes.</p>}
      {/* One screen, three ways in (Manas, 19 Dec): password, Send OTP, Sign In with OTP. Enter = Sign In, which uses
          the password if one is typed, otherwise the code. Every account can sign in by OTP; a password is optional. */}
      <form action={signInAuto} autoComplete="on" className="signin-one">
        <label>Work Email<input name="email" type="email" required autoComplete="username" defaultValue={email} autoFocus={!email} /></label>
        <label>
          <span className="label-row">Password <Link className="small" href={`/login/reset?${new URLSearchParams({ email })}`}>Forgot Password?</Link></span>
          <input name="password" type="password" autoComplete="current-password" autoFocus={!!email && !sent} placeholder="Leave blank to use an OTP" />
        </label>
        <button className="btn primary" type="submit">Sign In</button>
        <div className="or"><span>or use a one-time code (OTP)</span></div>
        <div className="otp-row">
          <input name="code" inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="6-digit OTP" aria-label="6-Digit OTP" autoFocus={!!sent} />
          <button className="btn" type="submit" formAction={sendCode}>{sent ? "Resend OTP" : "Send OTP"}</button>
        </div>
        <button className="btn otp-go" type="submit" formAction={signInWithCode}>Sign In with OTP</button>
        {remember}
        <input type="hidden" name="purpose" value="LOGIN" />
        <input type="hidden" name="next" value={next} />
      </form>
      <p className="small links links-center">
        <span className="muted">New to Pulse?</span>
        <Link href="/request-access">Request Access</Link>
      </p>
    </AuthCard>
  );
}
