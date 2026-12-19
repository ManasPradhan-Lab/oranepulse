// Shared bits of the delivery screens (module M2): program tabs, messages, import box, notes, program picker.
import Link from "next/link";
import type { Program, Customer, Role } from "@prisma/client";
import { formatDate } from "@/lib/dates";
import { SECTION_LABEL, sectionVisible, settingsOf, type Section } from "@/server/delivery/context";
import { deliveryRights, type DeliveryRights } from "@/server/delivery/rights";

const ORDER: Section[] = ["requirements", "dependencies", "risks", "decisions", "deliverables", "scope", "documents", "settings"];

/** Sections kept under the tab row's More ▾ (Manas 19 Dec: "make a more menu put these inside that"). */
const MORE = new Set<string>(["deliverables", "scope", "documents", "settings"]);

/** The tab row: main tabs, then a More ▾ menu for the rest. A page under More shows its name on the menu button. */
function TabRow({ code, may, on, label }: { code: string; may: DeliveryRights; on?: string; label?: string }) {
  const tabs = tabsFor(code, may);
  const main = tabs.filter((t) => !MORE.has(t.key));
  const more = tabs.filter((t) => MORE.has(t.key));
  const cur = more.find((t) => t.key === on);
  return (
    <nav className="tabs ptabs" aria-label={label}>
      {main.map((t) => (
        <Link key={t.key} href={t.href} className={t.key === on ? "on" : ""} aria-current={t.key === on ? "page" : undefined}>{t.label}</Link>
      ))}
      {more.length > 0 && (
        <details className={`tab-more${cur ? " on" : ""}`}>
          <summary>{cur ? cur.label : "More"} ▾</summary>
          <div className="tab-more-menu">
            {more.map((t) => <Link key={t.key} href={t.href} className={t.key === on ? "on" : ""} aria-current={t.key === on ? "page" : undefined}>{t.label}</Link>)}
          </div>
        </details>
      )}
    </nav>
  );
}

/** Section tabs in order, with Tasks (the Plan Grid) right after Requirements (Manas 19 Dec: "put task tab also here"). */
function tabsFor(code: string, may: DeliveryRights) {
  const c = encodeURIComponent(code);
  const out: { key: Section | "tasks"; href: string; label: string }[] = [];
  for (const s of ORDER.filter((x) => sectionVisible(may, x))) {
    out.push({ key: s, href: `/programs/${c}/${s}`, label: SECTION_LABEL[s] });
    if (s === "requirements" && may.decision.view) out.push({ key: "tasks", href: `/programs/${c}/grid`, label: "Tasks" });
  }
  if (may.decision.view && !out.some((t) => t.key === "tasks")) out.unshift({ key: "tasks", href: `/programs/${c}/grid`, label: "Tasks" });
  return out;
}

/**
 * The slim program header (Manas 19 Dec, "make it slim across"): program code, the section tabs (the active tab is the
 * page title), an optional info hint and the page's actions, all on one line.
 */
export function ProgramTabs({ program, may, on, actions, hint }: { program: Pick<Program, "code" | "number" | "name">; may: DeliveryRights; on: Section; actions?: React.ReactNode; hint?: string }) {
  return (
    <div className="phead">
      <h1 className="sr-only">{SECTION_LABEL[on]} · {program.code}</h1>
      <Link className="phead-prog" href={`/programs/${program.code}`} title={`${program.number} · ${program.name}: overview`}>{program.code}</Link>
      <TabRow code={program.code} may={may} on={on} label={`${program.code} sections`} />
      {hint && <span className="phead-hint" title={hint} aria-label={hint}>ⓘ</span>}
      {actions && <span className="phead-actions">{actions}</span>}
    </div>
  );
}

/** The delivery tabs on the program overview (only the sections the role may open). */
export async function DeliveryLinks({ code, programId, role }: { code: string; programId: string; role: Role }) {
  const may = deliveryRights(role, await settingsOf(programId));
  return <TabRow code={code} may={may} />;
}

export function Flash({ e, ok }: { e?: string; ok?: string }) {
  if (e) return <p className="flash bad" role="alert">{e.slice(0, 200)}</p>;
  if (ok) return <p className="flash good" role="status">{ok.slice(0, 200)}</p>;
  return null;
}

/** Import (xlsx/csv) with its Download Template link. `action` is a server action taking programId + file. */
export function ImportBox({ action, programId, kind, label, button = "Import" }: { action: (f: FormData) => Promise<void>; programId: string; kind: string; label: string; button?: string }) {
  return (
    <details className="importbox">
      <summary className="btn">{button}</summary>
      <form action={action} className="stack">
        <input type="hidden" name="programId" value={programId} />
        <p className="small muted">Upload {label} as .xlsx or .csv. Rows with an existing ID are updated, new IDs are added.</p>
        <input type="file" name="file" accept=".xlsx,.csv" required />
        <div className="form-row">
          <button className="btn primary">Import</button>
          <a className="btn" href={`/api/delivery/template/${kind}`}>Download Template</a>
        </div>
      </form>
    </details>
  );
}

type Note = { id: string; at: Date; text: string; kind: string; user: { name: string } | null };

/** Update log of a record, oldest workbook log first, then entries made in Pulse, newest first. */
export function NotesPanel({ notes, legacy, action, hidden, canAdd, title = "Update Log" }: {
  notes: Note[]; legacy?: string | null; action: (f: FormData) => Promise<void>; hidden: Record<string, string>; canAdd: boolean; title?: string;
}) {
  return (
    <section className="widget">
      <header>{title}</header>
      {canAdd && (
        <form action={action} className="form-row" style={{ marginBottom: 10 }}>
          {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input name="text" placeholder="Add an update" required maxLength={2000} style={{ flex: 1 }} />
          <button className="btn">Add Update</button>
        </form>
      )}
      <ul className="log">
        {notes.map((n) => (
          <li key={n.id}>
            <span className="muted small">{formatDate(n.at)} · {n.user?.name ?? "System"}{n.kind !== "NOTE" ? ` · ${n.kind.charAt(0) + n.kind.slice(1).toLowerCase()}` : ""}</span>
            <div>{n.text}</div>
          </li>
        ))}
        {legacy && <li><span className="muted small">From the register</span><div className="pre">{legacy}</div></li>}
      </ul>
      {!notes.length && !legacy && <p className="muted">No updates yet.</p>}
    </section>
  );
}

export function ProgramPicker({ section, programs }: { section: Exclude<Section, "settings">; programs: (Program & { customer: Customer | null })[] }) {
  return (
    <>
      <h1>{SECTION_LABEL[section]}</h1>
      <p className="muted">Pick a program.</p>
      <section className="widget">
        <table>
          <thead><tr><th>No.</th><th>Program</th><th>Customer</th><th>Type</th></tr></thead>
          <tbody>
            {programs.map((p) => (
              <tr key={p.id}>
                <td>{p.number}</td>
                <td><Link href={`/programs/${p.code}/${section}`}>{p.name}</Link></td>
                <td>{p.customer?.name ?? "–"}</td><td>{p.type}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!programs.length && <p className="muted">You have no program where you can see this.</p>}
      </section>
    </>
  );
}

/** Coloured status pill for the free-text statuses of the registers. */
export function Pill({ s, tone }: { s: string | null | undefined; tone?: "done" | "prog" | "late" | "risk" | "todo" | "sign" }) {
  const t = String(s ?? "").trim();
  if (!t) return <span className="muted">–</span>;
  const auto = tone ?? (/^(closed|done|signed|received|approved|complete|decided|delivered|accepted)/i.test(t) ? "done"
    : /(progress|review|dev|uat|pending)/i.test(t) ? "prog" : /(late|overdue|high|rejected|blocked)/i.test(t) ? "late"
    : /(medium|risk|hold)/i.test(t) ? "risk" : "todo");
  return <span className={`loz ${auto}`}>{t.replace(/_/g, " ")}</span>;
}
