"use client";
// ⓘ help next to a toolbar (Manas, 19 Dec): long how-to lines go behind this button to free space on screen.
// Click (or focus and Enter) opens the list; clicking elsewhere or Esc closes it.
import { useEffect, useRef } from "react";

export function HelpTip({ title = "How this works", items, align = "right" }: { title?: string; items: React.ReactNode[]; align?: "left" | "right" }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => { const d = ref.current; if (d?.open && !(e.target instanceof Node && d.contains(e.target))) d.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && ref.current?.open) ref.current.open = false; };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className={`pop-wrap help-tip ${align}`}>
      <summary className="btn sm help-i" aria-label={title} title={title}>ⓘ</summary>
      <div className="pop help-pop" role="note">
        <b>{title}</b>
        <ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </div>
    </details>
  );
}
