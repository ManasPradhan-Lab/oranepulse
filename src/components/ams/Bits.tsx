// Small shared pieces of the AMS screens (tickets and Change Board).
import Link from "next/link";
import type { SlaState } from "@/server/ams/sla";
import { minText } from "@/server/ams/sla";
import { TEMPLATES } from "@/server/ams/csv";
import { importAms } from "@/server/ams/import-actions";

const ARROW: Record<string, string> = { P1: "↑↑", P2: "↑", P3: "→", P4: "↓" };
export function Pri({ p }: { p: string }) {
  return <span className={`pri ${p}`} title={`Priority ${p}`}>{ARROW[p]} {p}</span>;
}

export function Ref({ r }: { r: string }) {
  return <span className="ref">{r}</span>;
}

const TONE: Record<string, string> = { G: "done", A: "risk", R: "late", N: "", P: "purple" };
export function SlaTag({ s, showLeft }: { s: SlaState; showLeft?: boolean }) {
  const open = !["Met", "Stopped · CR"].includes(s.label) && s.label !== "Paused";
  return (
    <>
      <span className={`loz ${TONE[s.tone]}`}>{s.label}</span>
      {showLeft && open && <div className="muted small">{s.leftMin >= 0 ? `${minText(s.leftMin)} left` : `over by ${minText(-s.leftMin)}`}</div>}
    </>
  );
}

export function Tabs({ items, on }: { items: [string, string][]; on: string }) {
  return (
    <div className="tabs" style={{ marginBottom: 8 }}>
      {items.map(([href, label]) => <Link key={href} href={href} className={href === on ? "on" : ""}>{label}</Link>)}
    </div>
  );
}

/** Import button with its template link (every import has a downloadable template). */
export function ImportBox({ kind, label = "Import" }: { kind: string; label?: string }) {
  const t = TEMPLATES[kind];
  return (
    <details className="import">
      <summary className="btn">{label}</summary>
      <div>
        <form action={importAms} className="stack">
          <input type="hidden" name="kind" value={kind} />
          <input type="file" name="file" accept=".csv,text/csv" required />
          <p className="muted small">{t.help} Save from Excel as CSV.</p>
          <div className="form-row">
            <button className="btn primary">Import CSV</button>
            <a className="btn" href={`/api/ams/template/${kind}`}>Download Template</a>
          </div>
        </form>
      </div>
    </details>
  );
}

export function Flash({ e, saved, msg }: { e?: string; saved?: string; msg?: string }) {
  return (
    <>
      {e && <p className="err" role="alert">{e.slice(0, 400)}</p>}
      {msg && !e && <p className="ok small">{msg.slice(0, 300)}</p>}
      {saved && !e && !msg && <p className="ok small">Saved.</p>}
    </>
  );
}

export { when } from "@/server/ams/money";
