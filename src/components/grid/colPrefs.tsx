"use client";
// Column options shared by the grids (Manas 19 Dec): drag a column edge to resize it, Word Wrap, and Reset to Default.
// Kept per user and per grid in this browser (localStorage), so each person keeps their own layout.
import { useCallback, useMemo, useSyncExternalStore } from "react";

export type ColPrefs = { widths: Record<string, number>; wrap: boolean };
const EMPTY: ColPrefs = { widths: {}, wrap: false };
const MIN_W = 40;
const MAX_W = 1200;

const EVT = "pulse-grid-prefs";
const subscribe = (cb: () => void) => { window.addEventListener(EVT, cb); window.addEventListener("storage", cb); return () => { window.removeEventListener(EVT, cb); window.removeEventListener("storage", cb); }; };
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

export function useColPrefs(storeKey: string) {
  const key = `pulse-grid:${storeKey}`;
  // the server render and the first client render use the defaults; the saved layout comes in right after
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const prefs = useMemo<ColPrefs>(() => {
    try { const v = JSON.parse(raw ?? "null"); return v && typeof v === "object" ? { widths: v.widths ?? {}, wrap: !!v.wrap } : EMPTY; } catch { return EMPTY; }
  }, [raw]);
  const put = useCallback((f: (p: ColPrefs) => ColPrefs) => {
    let cur: ColPrefs = EMPTY;
    try { const v = JSON.parse(read(key) ?? "null"); if (v && typeof v === "object") cur = { widths: v.widths ?? {}, wrap: !!v.wrap }; } catch { /* bad JSON */ }
    const n = f(cur);
    try { if (!Object.keys(n.widths).length && !n.wrap) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(n)); } catch { /* storage full or off */ }
    window.dispatchEvent(new Event(EVT));
  }, [key]);
  const setWidth = useCallback((col: string, w: number | null) => put((p) => {
    const widths = { ...p.widths };
    if (w == null) delete widths[col]; else widths[col] = Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
    return { ...p, widths };
  }), [put]);
  const setWrap = useCallback((wrap: boolean) => put((p) => ({ ...p, wrap })), [put]);
  const reset = useCallback(() => put(() => EMPTY), [put]);
  const changed = prefs.wrap || Object.keys(prefs.widths).length > 0;
  return { ...prefs, setWidth, setWrap, reset, changed, widthOf: (col: string, def: number) => prefs.widths[col] ?? def };
}

/** The grab handle on a header cell's right edge. Drag to resize; double-click puts that column back to its default. */
export function ColResize({ width, onResize, label }: { width: number; onResize: (w: number | null) => void; label: string }) {
  const down = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = width;
    const move = (m: MouseEvent) => onResize(w0 + m.clientX - x0);
    const up = () => {
      document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); document.body.classList.remove("col-resizing");
      // the click that ends a drag must not also sort the column
      const eat = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
    };
    document.body.classList.add("col-resizing");
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  };
  return (
    <span className="col-rs" role="separator" aria-orientation="vertical" aria-label={`Resize ${label}`} title="Drag to resize; double-click for the default width"
      onMouseDown={down} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); onResize(null); }} />
  );
}

/** Word Wrap and Reset to Default, for a grid's top toolbar. */
export function ColOptions({ wrap, setWrap, reset, changed }: { wrap: boolean; setWrap: (w: boolean) => void; reset: () => void; changed: boolean }) {
  return (
    <span className="col-opts" title="Drag a column header's right edge to resize it">
      <label className="small"><input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Word Wrap</label>
      <button type="button" className="btn sm" onClick={reset} disabled={!changed} title="Default column widths and no word wrap">Reset to Default</button>
    </span>
  );
}
