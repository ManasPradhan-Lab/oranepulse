import Link from "next/link";
import { AuthCard } from "@/components/AuthCard";
import { sendCode, resetPassword } from "../actions";

export const metadata = { title: "Reset Password · Orane Pulse" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ email?: string; sent?: string; e?: string }> }) {
  const { email = "", sent, e } = await searchParams;
  return (
    <AuthCard title="Reset Password">
      {e && <p className="err">{e.slice(0, 120)}</p>}
      {!sent ? (
        <form action={sendCode}>
          <p className="muted small">We email you a 6-digit code. Then you choose a new password.</p>
          <label>Work Email<input name="email" type="email" required autoComplete="username" defaultValue={email} /></label>
          <input type="hidden" name="purpose" value="RESET" />
          <button className="btn primary" type="submit">Email Me a Code</button>
        </form>
      ) : (
        <form action={resetPassword}>
          <p className="muted small">If {email} has an account, a code is on its way. You will be signed out everywhere else.</p>
          <input type="hidden" name="email" value={email} />
          <label>6-Digit Code<input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" /></label>
          <label>New Password<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label>
          <label>Confirm Password<input name="confirm" type="password" required minLength={10} autoComplete="new-password" /></label>
          <p className="muted small">At least 10 characters, with a number and a symbol.</p>
          <button className="btn primary" type="submit">Set Password and Sign In</button>
        </form>
      )}
      <p className="small links"><Link href="/login">Back to Sign In</Link></p>
    </AuthCard>
  );
}
