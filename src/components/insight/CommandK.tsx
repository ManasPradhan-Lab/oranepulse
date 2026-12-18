"use client";
// ⌘K / Ctrl K search palette. Results come from /api/search (permission-filtered on the server).
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Hit = { title: string; sub: string; href: string };
type Res = { groups: { group: string; hits: Hit[] }[]; hiddenMoney: boolean };

export function CommandK() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Res>({ groups: [], hiddenMoney: false });
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const flat = res.groups.flatMap((g) => g.hits);

  useEffect(() => {
    const o = () => { setOpen(true); setTimeout(() => input.current?.focus(), 0); };
    window.addEventListener("pulse:search", o);
    return () => window.removeEventListener("pulse:search", o);
  }, []);
  useEffect(() => {
    if (!open || q.trim().length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal }).then((r) => r.json()).then((r: Res) => { setRes(r); setI(0); }).catch(() => {});
    }, 180);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, open]);

  const go = (h?: Hit) => { if (!h) return; setOpen(false); setQ(""); router.push(h.href); };
  const short = q.trim().length < 2;
  let k = -1;
  return (
    <>
      <button type="button" className="search" onClick={() => window.dispatchEvent(new Event("pulse:search"))} aria-label="Search everything">
        Search Everything <kbd>⌘K</kbd>
      </button>
      {open && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="kbar" role="dialog" aria-label="Search">
            <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks, references (TSK-0042), people, milestones…" aria-label="Search"
              onKeyDown={(e) => {
                if (e.key === "Escape") setOpen(false);
                else if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(flat.length - 1, x + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
                else if (e.key === "Enter") { if (flat[i]) go(flat[i]); else if (!short) { setOpen(false); router.push(`/search?q=${encodeURIComponent(q)}`); } }
              }} />
            <div className="kres">
              {short && <p className="muted small">Type at least 2 letters. Try “budget”, “MM”, a name, or a reference like “TSK-0042”.</p>}
              {!short && res.groups.map((g) => (
                <div key={g.group}>
                  <h6>{g.group} · {g.hits.length}</h6>
                  {g.hits.map((h) => { k++; const n = k; return (
                    <button key={h.href + h.title} className={n === i ? "on" : ""} onMouseEnter={() => setI(n)} onClick={() => go(h)}>{h.title}<small>{h.sub}</small></button>
                  ); })}
                </div>
              ))}
              {!short && !flat.length && <p className="muted small">No results.</p>}
              {!short && res.hiddenMoney && <p className="muted small">Financial results are hidden for your role.</p>}
            </div>
            <div className="kfoot muted small">↑ ↓ to move · Enter to open · Esc to close {short ? "" : "· Enter with nothing selected shows all results"}</div>
          </div>
        </div>
      )}
    </>
  );
}
