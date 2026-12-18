"use client";
// A submit button that disables itself and shows a message while its form's server action runs.
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, className = "btn primary", name, value }: { children: React.ReactNode; pending?: string; className?: string; name?: string; value?: string }) {
  const s = useFormStatus();
  return (
    <button className={className} type="submit" disabled={s.pending} name={name} value={value} aria-busy={s.pending}>
      {s.pending ? pending ?? "Working…" : children}
    </button>
  );
}
