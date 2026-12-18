import Image from "next/image";
import { signIn } from "./actions";

export const metadata = { title: "Sign In · Orane Pulse" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string; next?: string }> }) {
  const { e, next } = await searchParams;
  return (
    <main className="login">
      <form action={signIn} className="login-card">
        <div className="brand">
          <Image src="/orane-logo.png" alt="Orane" width={120} height={29} priority />
          <span className="brand-sep" />
          <b>Pulse</b>
        </div>
        <h1>Sign In to Delivery Hub</h1>
        {e && <p className="err">Email or password is not right.</p>}
        <label>Work Email<input name="email" type="email" required autoComplete="username" /></label>
        <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
        <input type="hidden" name="next" value={next || "/"} />
        <button className="btn primary" type="submit">Sign In</button>
        <p className="muted small">Email one-time code and Request Access come next.</p>
      </form>
    </main>
  );
}
