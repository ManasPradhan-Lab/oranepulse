import Link from "next/link";
import { cookies } from "next/headers";
import { EMAIL_COOKIE, rememberDays } from "@/lib/session";
import { AuthCard } from "@/components/AuthCard";
import { signIn, sendCode, signInWithCode } from "./actions";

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
  const remember = days > 0 && (
    <label className="check"><input type="checkbox" name="remember" defaultChecked={!!saved} /> Remember me on this device for {days} days</label>
  );
  const code = mode === "code";
  const tab = (m: "password" | "code", label: string) => (
    <Link className={(m === "code") === code ? "on" : ""} href={`/login?${new URLSearchParams({ ...(m === "code" ? { mode: "code" } : {}), email, next })}`}>{label}</Link>
  );
  return (
    <AuthCard title="Sign In to Delivery Hub">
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
