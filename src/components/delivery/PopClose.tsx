"use client";
// Pop-ups on the Requirements screen are <details> boxes (Manas 19 Dec): × closes the one it sits in, Esc closes any
// that is open (Esc inside a type-to-search list closes the list first).
import { useEffect } from "react";

export function PopClose() {
  return (
    <button type="button" className="btn sm pop-x" aria-label="Close" title="Close (Esc)"
      onClick={(e) => { const d = e.currentTarget.closest("details"); if (d) d.open = false; }}>×</button>
  );
}

export function EscClosesPopovers() {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const open = [...document.querySelectorAll<HTMLDetailsElement>("main details.importbox[open]")];
      if (!open.length) return;
      open.forEach((d) => { d.open = false; });
      (open[0].querySelector("summary") as HTMLElement | null)?.focus();
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, []);
  return null;
}
