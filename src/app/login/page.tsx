import Link from "next/link";
import { cookies, headers } from "next/headers";
import { testLoginsAllowed } from "@/lib/testLogin";
import { EMAIL_COOKIE, rememberDays } from "@/lib/session";
import { AuthCard } from "@/components/AuthCard";
import { signIn, sendCode, signInWithCode, testSignIn } from "./actions";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/permissions";

export const metadata = { title: "Sign In · Orane Pulse" };

type SP = { e?: string; next?: string; mode?: string; email?: string; sent?: string };
const ERR: Record<string, string> = {
  bad: "Email or password is not right.",
  code: "That code is not right or has expired. Check the latest email, or send a new code.",
  locked: "Too many tries. Wait 15 minutes, or reset your password.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { e, next = "", mode, sent } = sp;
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
  const code = mode === "code";
  const tab = (m: "password" | "code", label: string) => (
    <Link className={(m === "code") === code ? "on" : ""} href={`/login?${new URLSearchParams({ ...(m === "code" ? { mode: "code" } : {}), email, next })}`}>{label}</Link>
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
      <div className="tabs">{tab("password", "Password")}{tab("code", "Email Code")}</div>
      {e && <p className="err">{ERR[e] ?? ERR.bad}</p>}
      {!code && (
        <form action={signIn} autoComplete="on">
          <label>Work Email<input name="email" type="email" required autoComplete="username" defaultValue={email} autoFocus={!email} /></label>
          <label>Password<input name="password" type="password" required autoComplete="current-password" autoFocus={!!email} /></label>
          {remember}
          <input type="hidden" name="next" value={next} />
          <button className="btn primary" type="submit">Sign In</button>
        </form>
      )}
      {code && !sent && (
        <form action={sendCode}>
          <label>Work Email<input name="email" type="email" required autoComplete="username" defaultValue={email} /></label>
          <input type="hidden" name="purpose" value="LOGIN" />
          <input type="hidden" name="next" value={next} />
          <button className="btn primary" type="submit">Email Me a Code</button>
        </form>
      )}
      {code && sent && (
        <form action={signInWithCode}>
          <p className="muted small">If {email} has an account, a 6-digit code is on its way. It works once, for 10 minutes.</p>
          <input type="hidden" name="email" value={email} />
          <label>6-Digit Code<input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" autoFocus /></label>
          {remember}
          <input type="hidden" name="next" value={next} />
          <button className="btn primary" type="submit">Sign In</button>
          <Link className="small" href={`/login?${new URLSearchParams({ mode: "code", email, next })}`}>Send a new code</Link>
        </form>
      )}
      <p className="small links">
        <Link href={`/login/reset?${new URLSearchParams({ email })}`}>Forgot Password?</Link>
        <Link href="/request-access">Request Access</Link>
      </p>
    </AuthCard>
  );
}
