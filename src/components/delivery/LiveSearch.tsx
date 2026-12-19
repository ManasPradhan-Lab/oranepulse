"use client";
// Live search for the Gap list (Manas 19 Dec): filters the rows as you type, on every text field of a Gap (Gap ID,
// Area, Requirement, AS-IS, TO-BE, Resolution, owner, Solution IDs, stage …). Each row carries its text in data-s.
import { useState } from "react";

/** In the Gap grid there is no table to filter here: the text goes to the grid (event "req-search"), which filters itself. */
export function LiveSearch({ target, total, grid = false }: { target: string; total: number; grid?: boolean }) {
  const [q, setQ] = useState("");
  const [n, setN] = useState(total);
  const run = (text: string) => {
    setQ(text);
    if (grid) { window.dispatchEvent(new CustomEvent("req-search", { detail: text })); return; }
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    document.querySelectorAll<HTMLTableRowElement>(`${target} tbody tr[data-s]`).forEach((tr) => {
      const ok = words.every((w) => (tr.dataset.s ?? "").includes(w));
      tr.classList.toggle("lf-hide", !ok);
      if (ok) shown++;
    });
    setN(shown);
  };
  return (
    <span className="req-live">
      <input type="search" value={q} onChange={(e) => run(e.target.value)} placeholder="Search Gap ID, Area, Requirement, AS-IS, TO-BE, owner…" aria-label="Search Gaps" data-screen-search data-nodirty />
      <span className="small muted" aria-live="polite">{q && !grid ? `${n} of ${total} Gaps` : ""}</span>
    </span>
  );
}
