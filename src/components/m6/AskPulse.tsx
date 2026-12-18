"use client";
// Ask Pulse (Manas's look, 18 Dec): small round button bottom-right (draggable, "Ask Pulse / Drag to move"),
// a pill bar with an "Ask Pulse" chip, "Ask anything…" and a send arrow, and a compact answer panel above it.
// Shortcut A (when not typing). Calls POST /api/ask; keys never reach the browser.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Src = { ref: string; type: string; title: string; url: string; cited: boolean };
type Res = { answer: string; sources: Src[]; searched: number; hidden: number; simulated: boolean; provider: string; model: string; note: string | null; error?: string };

export function AskPulse() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null);
  const drag = useRef<{ x: number; y: number; r: number; b: number; moved: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape") setOpen(false);
      if (e.key.toLowerCase() !== "a" || e.metaKey || e.ctrlKey || e.altKey || t.closest("input,textarea,select,[contenteditable=true]")) return;
      e.preventDefault(); setOpen(true); setTimeout(() => input.current?.focus(), 0);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q }) });
      const j = await r.json();
      setRes(r.ok ? j : { error: j.error ?? "Ask Pulse could not answer.", answer: "", sources: [], searched: 0, hidden: 0, simulated: true, provider: "", model: "", note: null });
    } catch { setRes({ error: "Network error.", answer: "", sources: [], searched: 0, hidden: 0, simulated: true, provider: "", model: "", note: null }); }
    setBusy(false);
  }

  const style = pos ? { right: pos.right, bottom: pos.bottom } : undefined;
  if (!open)
    return (
      <button className="ask-fab" style={style} title="Ask Pulse / Drag to move" aria-label="Ask Pulse"
        onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); drag.current = { x: e.clientX, y: e.clientY, r: window.innerWidth - b.right, b: window.innerHeight - b.bottom, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true; if (d.moved) setPos({ right: Math.max(4, d.r - dx), bottom: Math.max(4, d.b - dy) }); }}
        onPointerUp={() => { const d = drag.current; drag.current = null; if (!d?.moved) { setOpen(true); setTimeout(() => input.current?.focus(), 0); } }}>
        ✦
      </button>
    );

  const linkify = (text: string) => text.split(/(\[[^\]]+\])/g).map((part, i) => {
    const m = part.match(/^\[([^\]]+)\]$/);
    const s = m && res?.sources.find((x) => x.ref.toUpperCase() === m[1].toUpperCase());
    return s ? <Link key={i} href={s.url} className="idchip" onClick={() => setOpen(false)}>{s.ref}</Link> : <span key={i}>{part}</span>;
  });

  return (
    <div className="ask-bar" style={style}>
      {(res || busy) && (
        <div className="ask-panel" aria-live="polite">
          <h4>Ask Pulse {res && (res.simulated ? <span className="loz">Simulated</span> : <span className="loz prog">{res.model}</span>)}<span style={{ flex: 1 }} /><button className="btn sm" onClick={() => { setRes(null); setOpen(false); }} aria-label="Close">✕</button></h4>
          {busy && <p className="muted">Searching your records…</p>}
          {res?.error && <p className="err">{res.error}</p>}
          {res && !res.error && !busy && (<>
            <p>{linkify(res.answer)}</p>
            {res.note && <p className="small muted">{res.note}</p>}
            {res.sources.length > 0 && (<>
              <b className="small">Sources</b>
              <ol className="ask-src small">{res.sources.map((s) => <li key={s.ref}><Link href={s.url} onClick={() => setOpen(false)}>{s.ref}</Link> {s.title} <span className="muted">· {s.type}</span></li>)}</ol>
            </>)}
            <p className="small muted">Searched {res.searched} records you can see{res.hidden ? ` · ${res.hidden} more matched but are hidden by your permissions` : ""}.</p>
          </>)}
        </div>
      )}
      <form className="ask-pill" onSubmit={ask}>
        <span className="tagx">Ask Pulse</span>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask anything… e.g. why is EEP late?" aria-label="Ask Pulse" maxLength={500} />
        <button aria-label="Send" disabled={busy}>↑</button>
        <button type="button" aria-label="Close" style={{ background: "transparent", color: "var(--muted)" }} onClick={() => setOpen(false)}>✕</button>
      </form>
    </div>
  );
}
