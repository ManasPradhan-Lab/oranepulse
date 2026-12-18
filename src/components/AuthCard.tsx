import Image from "next/image";

/** The white card used by sign-in, password reset and request access. */
export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="login">
      <div className="login-card">
        <div className="brand">
          <Image src="/orane-logo.png" alt="Orane" width={120} height={29} priority />
          <span className="brand-sep" />
          <b>Pulse</b>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}
