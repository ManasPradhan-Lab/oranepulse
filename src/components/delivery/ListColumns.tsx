"use client";
// Columns picker for the Requirements list (Manas 19 Dec): show or hide any Gap field. Cells carry data-col; hidden
// ones are hidden by a style rule, so the list, its sort and its Excel download follow. Kept per user in the browser.
import { useSyncExternalStore } from "react";

export type ListCol = { key: string; label: string; on: boolean };
const EVT = "pulse-list-cols";
const subscribe = (cb: () => void) => { window.addEventListener(EVT, cb); window.addEventListener("storage", cb); return () => { window.removeEventListener(EVT, cb); window.removeEventListener("storage", cb); }; };

export function ListColumns({ cols, storeKey, table }: { cols: ListCol[]; storeKey: string; table: string }) {
  const key = `pulse-cols:${storeKey}`;
  const raw = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(key); } catch { return null; } }, () => null);
  let saved: Record<string, boolean> = {};
  try { saved = JSON.parse(raw ?? "{}") ?? {}; } catch { /* bad JSON: defaults */ }
  const isOn = (c: ListCol) => saved[c.key] ?? c.on;
  const put = (next: Record<string, boolean> | null) => {
    try { if (next && Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next)); else localStorage.removeItem(key); } catch { /* storage off */ }
    window.dispatchEvent(new Event(EVT));
  };
  const hidden = cols.filter((c) => !isOn(c));
  const shown = cols.length - hidden.length;
  return (
    <>
      {hidden.length > 0 && <style>{hidden.map((c) => `${table} [data-col="${c.key}"]`).join(",") + "{display:none}"}</style>}
      <details className="importbox req-cols">
        <summary className="btn sm" title="Show or hide columns">▥ Columns <span className="muted">{shown}/{cols.length}</span></summary>
        <div className="req-pop req-cols-pop" role="group" aria-label="Show columns">
          {cols.map((c) => (
            <label key={c.key} className="pop-row small"><input type="checkbox" checked={isOn(c)} onChange={(e) => put({ ...saved, [c.key]: e.target.checked })} /> {c.label}</label>
          ))}
          <div className="req-cols-foot">
            <button type="button" className="btn sm" onClick={() => put(Object.fromEntries(cols.map((c) => [c.key, true])))}>Show All</button>
            <button type="button" className="btn sm" onClick={() => put(null)}>Reset to Default</button>
          </div>
        </div>
      </details>
    </>
  );
}
