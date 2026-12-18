"use client";
// Status bar (Manas 18 Dec): version on the left, the live Project Log feed in plain text, theme on the right.
// The feed polls /api/log/feed; it is empty for roles that cannot see a Project Log.
import Link from "next/link";
import { useEffect, useState } from "react";
import { ThemeSwitch } from "./ShellPrefs";

type Item = { id: string; at: string; kind: string; text: string };
const POLL_MS = 15000;

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - +new Date(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function StatusBar({ version, theme }: { version: string; theme: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let stop = false;
    const load = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/log/feed", { cache: "no-store" });
        if (!r.ok) return;
        const j = await r.json();
        if (!stop) { setAllowed(j.allowed); setItems(j.items); setNow(Date.now()); }
      } catch { /* offline: keep the last feed */ }
    };
    load();
    const t = setInterval(load, POLL_MS);
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  const last = items[0];
  return (
    <footer className="statusbar">
      <Link href="/about/versions" className="ver" title="Version history">Orane Pulse {version}</Link>
      {allowed && (
        <button type="button" className="feed" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Project Log, last 7 days">
          <span className="live" aria-hidden />
          {last ? <>{last.text} · {ago(last.at, now)}</> : "No changes in the last 7 days"}
          {items.length > 1 && <em> · {items.length} in 7 days</em>}
        </button>
      )}
      <span className="grow" />
      <ThemeSwitch initial={theme} />
      {open && (
        <div className="feed-panel" role="log" aria-live="polite">
          <div className="feed-head"><b>Project Log · last 7 days</b><button type="button" className="x" onClick={() => setOpen(false)} aria-label="Close">×</button></div>
          <pre>{items.map((i) => `${ago(i.at, now).padEnd(9)} ${i.text}`).join("\n") || "Nothing yet."}</pre>
        </div>
      )}
    </footer>
  );
}
