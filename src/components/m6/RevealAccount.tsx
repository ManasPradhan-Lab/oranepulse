"use client";
// Reveal a shared service account: emailed one-time code, then the password shows for 10 seconds.
import { useState } from "react";
import { requestRevealCode, revealServiceAccount } from "@/server/vault/actions";

export function RevealAccount({ id }: { id: string }) {
  const [step, setStep] = useState<"idle" | "code" | "shown">("idle");
  const [msg, setMsg] = useState("");
  const [pw, setPw] = useState("");
  if (step === "idle") return <button className="btn sm" onClick={async () => { const r = await requestRevealCode(id); setMsg(`Code sent to ${r.sentTo}`); setStep("code"); }}>Reveal</button>;
  if (step === "shown") return <span className="secret">{pw}</span>;
  return (
    <form className="form-row" action={async (f) => {
      const r = await revealServiceAccount(id, String(f.get("code")));
      if (!r.ok) return setMsg(r.error);
      setPw(r.password); setStep("shown");
      setTimeout(() => { setPw(""); setStep("idle"); setMsg(""); }, 10_000);
    }}>
      <input name="code" inputMode="numeric" maxLength={6} placeholder="6-digit code" className="m6-input" style={{ width: 110 }} autoFocus />
      <button className="btn sm primary">Show</button>
      <span className="small muted">{msg}</span>
    </form>
  );
}
