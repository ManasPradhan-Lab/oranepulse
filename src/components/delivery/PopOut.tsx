"use client";
// A side pane that can pop out to full screen (Esc or the button brings it back). Used by the Requirements library.
import { useEffect, useState, type ReactNode } from "react";

export function PopOut({ className = "", label, children }: { className?: string; label: string; children: ReactNode }) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => { document.removeEventListener("keydown", onKey); document.body.classList.remove("no-scroll"); };
  }, [full]);
  return (
    <aside className={`${className}${full ? " full" : ""}`} aria-label={label}>
      <button type="button" className="btn sm popout-btn" onClick={() => setFull((f) => !f)} title={full ? "Back to the list (Esc)" : "Pop out to full screen"}>
        {full ? "✕ Close full screen" : "⤢ Full screen"}
      </button>
      {children}
    </aside>
  );
}
