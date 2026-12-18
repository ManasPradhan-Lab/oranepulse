"use client";
// "/" = search THIS screen (Manas, 18 Dec): filters what the page shows; ⌘K / Ctrl K stays the global search.
// A screen with its own filter box marks it data-screen-search (the task grid, logs); "/" focuses that box.
// Otherwise a find bar filters every table row, inbox item and list row in the page, and says how many match.
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const ROWS = "main table tbody tr, main .ibx, main .hbar, main .kres button, main [data-row]";

function apply(q: string) {
  const t = q.trim().toLowerCase();
  let shown = 0, total = 0;
  document.querySelectorAll<HTMLElement>(ROWS).forEach((el) => {
    if (el.closest("form")) return; // never hide edit forms
    total++;
    const hit = !t || (el.innerText || "").toLowerCase().includes(t);
    el.style.display = hit ? "" : "none";
    if (hit) shown++;
  });
  return { shown, total };
}

/** Keyed by path: a new screen starts with a closed, empty find bar. */
export function ScreenSearch() {
  return <Find key={usePathname()} />;
}

function Find() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [n, setN] = useState({ shown: 0, total: 0 });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const o = () => {
      const own = document.querySelector<HTMLInputElement>("main [data-screen-search]");
      if (own) { own.focus(); own.select(); return; }
      setOpen(true);
      setTimeout(() => input.current?.focus(), 0);
    };
    window.addEventListener("pulse:find", o);
    return () => window.removeEventListener("pulse:find", o);
  }, []);

  if (!open) return null;
  const close = () => { apply(""); setQ(""); setOpen(false); };
  return (
    <div className="findbar" role="search">
      <span className="muted small">Search This Screen</span>
      <input ref={input} autoFocus value={q} placeholder="Filter rows on this page…" aria-label="Search this screen"
        onChange={(e) => { setQ(e.target.value); setN(apply(e.target.value)); }}
        onKeyDown={(e) => { if (e.key === "Escape") close(); }} />
      {q && <span className="muted small">{n.shown} of {n.total} rows</span>}
      <span className="muted small">⌘K searches everything</span>
      <button type="button" className="x" aria-label="Close screen search" onClick={close}>×</button>
    </div>
  );
}
