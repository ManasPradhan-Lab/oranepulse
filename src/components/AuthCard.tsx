import Image from "next/image";
import { AuthArt } from "./AuthArt";

/** Full-page sign-in layout (Manas, 19 Dec): logo and plan artwork on the left, the form on the right.
 *  Used by sign-in, password reset and request access. Narrow screens show the form alone. */
export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="login auth-split">
      <AuthArt />
      <section className="auth-pane">
        <div className="login-card">
          <div className="brand">
            <Image src="/orane-logo.png" alt="Orane" width={120} height={29} priority />
            <span className="brand-sep" />
            <b>Pulse</b>
          </div>
          <h1>{title}</h1>
          {children}
        </div>
      </section>
    </main>
  );
}
