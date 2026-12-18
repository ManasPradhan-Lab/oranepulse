"use client";
// ☆ star for the current page, and the Favorites + Quick Links menu (pulse-v1 fav.js). Links must be https.
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { toggleFavorite, removeFavorite, addQuickLink, removeQuickLink } from "@/server/insight/actions";

export type Fav = { id: string; path: string; label: string };
export type QL = { id: string; label: string; url: string; programCode?: string | null; mine: boolean; canRemove: boolean };

/** The page's own heading wins over a generic tab title ("Orane Pulse"). */
const pageLabel = () => {
  const t = document.title.split(" · ")[0].trim();
  const h = document.querySelector("main h1")?.textContent?.trim();
  return (t && t !== "Orane Pulse" ? t : h || t || "Page").slice(0, 80);
};

export function FavStar({ favs }: { favs: Fav[] }) {
  const path = usePathname();
  const sp = useSearchParams();
  const full = path + (sp.size ? `?${sp}` : "");
  const on = favs.some((f) => f.path === full);
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = () => start(async () => { await toggleFavorite(full, pageLabel()); });
    window.addEventListener("pulse:fav", t);
    return () => window.removeEventListener("pulse:fav", t);
  }, [full]);
  return (
    <button type="button" className={`iconbtn ${on ? "star-on" : ""}`} disabled={pending} title={on ? "Remove from Favorites (F)" : "Add to Favorites (F)"} aria-pressed={on}
      onClick={() => start(async () => { await toggleFavorite(full, pageLabel()); })}>{on ? "★" : "☆"}</button>
  );
}

export function LinksMenu({ favs, links, programs }: { favs: Fav[]; links: QL[]; programs: { id: string; code: string }[] }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="pop-wrap">
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Favorites ▾</button>
      {open && (
        <div className="pop" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <h6>Favorites</h6>
          {favs.length ? favs.map((f) => (
            <div className="pop-row" key={f.id}><Link href={f.path} onClick={() => setOpen(false)}>★ {f.label}</Link><button className="x" aria-label={`Remove ${f.label}`} onClick={() => start(() => removeFavorite(f.id))}>×</button></div>
          )) : <p className="muted small">Press ☆ (or F) on any page to add it.</p>}
          <h6>Quick Links</h6>
          {links.map((l) => (
            <div className="pop-row" key={l.id}>
              <a href={l.url} target="_blank" rel="noopener noreferrer">↗ {l.label}</a>
              <span className="muted small">{l.mine ? "Mine" : l.programCode}</span>
              {l.canRemove && <button className="x" aria-label={`Remove ${l.label}`} onClick={() => start(() => removeQuickLink(l.id))}>×</button>}
            </div>
          ))}
          {!links.length && <p className="muted small">No links yet.</p>}
          <form className="pop-form" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const el = e.currentTarget;
            start(async () => {
              const r = await addQuickLink({ label: String(f.get("label")), url: String(f.get("url")), programId: String(f.get("programId") || "") || null });
              if (r?.error) setErr(r.error); else { setErr(""); el.reset(); }
            });
          }}>
            <input name="label" placeholder="Name" required maxLength={80} />
            <input name="url" placeholder="https://…" required type="url" />
            <select name="programId" aria-label="Who sees it"><option value="">Only Me</option>{programs.map((p) => <option key={p.id} value={p.id}>Everyone in {p.code}</option>)}</select>
            <button className="btn" disabled={pending}>Add Link</button>
            {err && <p className="err small">{err}</p>}
          </form>
        </div>
      )}
    </div>
  );
}
