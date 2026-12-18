"use client";
// Keyboard shortcuts (pulse-v1 shell.js KEYS/GO). Ignored while typing in a field. ? shows the list; G ? the reference codes.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const KEYS: [string, string][] = [
  ["Ctrl K or ⌘ K", "Search everything (all programs, by permission)"], ["/", "Search this screen (filters the rows you see)"], ["?", "Show this list"], ["G then ?", "Reference codes"],
  ["Q", "Open sticky notes and start a note"], ["F", "Add or remove this page from Favorites"], ["[", "Show or hide the sidebar"], ["Esc", "Close a panel or dialog"],
];
/** G then a letter. Only destinations the person can open (ready sidebar entries) are active. */
export const GO: Record<string, [string, string]> = {
  w: ["/", "MyPulse"], d: ["/dashboards", "Dashboards"], p: ["/programs", "Programs"], t: ["/tasks", "Tasks"], r: ["/requirements", "Requirements"],
  e: ["/dependencies", "Dependencies"], m: ["/meetings", "Meetings"], o: ["/documents", "Documents"], k: ["/tickets", "Tickets"], c: ["/change-board", "Change Board"],
  u: ["/resources", "Resources"], s: ["/timesheets", "Timesheets"], h: ["/hr", "HR"], v: ["/vault", "Vault"], i: ["/reports", "Reports"], l: ["/pnl", "P&L"], x: ["/admin", "Admin"], // A alone opens Ask Pulse (M6)
};
const CODES: [string, string][] = [
  ["Project number", "4 digits; first digit = engagement type: 1 Product Development, 2 Digital Transformation, 3 AMS, 4 Internal (EEP 2001, EEP AMS 3001)"],
  ["TSK", "Task"], ["MS", "Milestone (2001-MS-SAP-M1)"], ["DEP", "Dependency"], ["RSK", "Risk"], ["REQ", "Resource request"], ["INC", "Incident"], ["SR", "Service request"],
  ["UAT", "UAT defect"], ["CR", "Change request"], ["MTG", "Meeting"], ["DOC", "Document"], ["TS", "Timesheet"],
];

export function Shortcuts({ allowed }: { allowed: string[] }) {
  const [help, setHelp] = useState<"" | "keys" | "codes">("");
  const router = useRouter();
  useEffect(() => {
    let g = 0;
    const fire = (n: string) => window.dispatchEvent(new Event(n));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); fire("pulse:search"); return; }
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "Escape") { setHelp(""); fire("pulse:close"); return; }
      if (Date.now() - g < 1200) {
        g = 0;
        if (e.key === "?") { setHelp("codes"); return; }
        const dest = GO[e.key.toLowerCase()];
        if (dest && allowed.includes(dest[0])) { e.preventDefault(); router.push(dest[0]); }
        return;
      }
      if (e.key === "g" || e.key === "G") { g = Date.now(); return; }
      if (e.key === "/") { e.preventDefault(); fire("pulse:find"); }
      else if (e.key === "?") setHelp((h) => (h ? "" : "keys"));
      else if (e.key === "q" || e.key === "Q") { e.preventDefault(); fire("pulse:notes"); }
      else if (e.key === "f" || e.key === "F") fire("pulse:fav");
      else if (e.key === "[") document.querySelector(".app")?.classList.toggle("noside");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [allowed, router]);
  if (!help) return null;
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setHelp(""); }}>
      <div className="kbar help" role="dialog" aria-label="Keyboard shortcuts">
        <nav className="tabs"><a href="#" className={help === "keys" ? "on" : ""} onClick={(e) => { e.preventDefault(); setHelp("keys"); }}>Keyboard Shortcuts</a><a href="#" className={help === "codes" ? "on" : ""} onClick={(e) => { e.preventDefault(); setHelp("codes"); }}>Reference Codes</a></nav>
        {help === "keys" ? (
          <table><tbody>
            {KEYS.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}
            {Object.entries(GO).filter(([, [p]]) => allowed.includes(p)).map(([k, [, l]]) => <tr key={k}><td><kbd>G</kbd> then <kbd>{k.toUpperCase()}</kbd></td><td>Go to {l}</td></tr>)}
          </tbody></table>
        ) : (
          <>
            <p className="muted small">References read PROJECTNO-CODE-SEQ, e.g. 2001-TSK-0042 or 3001-INC-1031. Numbers never reset.</p>
            <table><tbody>{CODES.map(([k, v]) => <tr key={k}><td><b>{k}</b></td><td>{v}</td></tr>)}</tbody></table>
          </>
        )}
        <div className="kfoot muted small">Esc to close</div>
      </div>
    </div>
  );
}
