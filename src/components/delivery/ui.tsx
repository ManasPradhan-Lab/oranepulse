// Shared bits of the delivery screens (module M2): program tabs, messages, import box, notes, program picker.
import Link from "next/link";
import type { Program, Customer, Role } from "@prisma/client";
import { formatDate } from "@/lib/dates";
import { SECTION_LABEL, sectionVisible, settingsOf, type Section } from "@/server/delivery/context";
import { deliveryRights, type DeliveryRights } from "@/server/delivery/rights";
import { requireUser } from "@/lib/auth";
import { canCloneProgram, canImportPlan, canManageProgram, roleIn } from "@/lib/permissions";
import { canSeeProjectLog } from "@/lib/projectLog";
import { ProgramMore } from "@/components/ProgramMore";

const ORDER: Section[] = ["requirements", "dependencies", "risks", "decisions", "deliverables", "scope", "documents", "settings"];

/** Every tab a program page can be on: the delivery sections plus the plan screens. */
export type ProgramTab = Section | "overview" | "tasks" | "milestones" | "timeline";

/** Sections kept under the tab row's More ▾ (Manas 19 Dec: "make a more menu put these inside that"). */
const MORE = new Set<string>(["deliverables", "scope", "documents", "settings"]);

/**
 * Tabs in order (Manas 19 Dec): Overview, Requirements, Tasks (the Plan Grid), Milestones, Timeline, Dependencies, Risks,
 * Decisions, then Deliverables, Scope, Documents and Settings under More ▾. Each only for roles that may open it.
 */
function tabsFor(code: string, may: DeliveryRights) {
  const c = encodeURIComponent(code);
  const plan = may.decision.view; // canView(role, "PLAN")
  const out: { key: ProgramTab; href: string; label: string }[] = [{ key: "overview", href: `/programs/${c}`, label: "Overview" }];
  for (const s of ORDER.filter((x) => sectionVisible(may, x))) {
    out.push({ key: s, href: `/programs/${c}/${s}`, label: SECTION_LABEL[s] });
    if (s === "requirements" && plan) out.push(...planTabs(c));
  }
  if (plan && !out.some((t) => t.key === "tasks")) out.splice(1, 0, ...planTabs(c));
  return out;
}
const planTabs = (c: string) => [
  { key: "tasks" as const, href: `/programs/${c}/grid`, label: "Tasks" },
  { key: "milestones" as const, href: `/programs/${c}/milestones`, label: "Milestones" },
  { key: "timeline" as const, href: `/programs/${c}/timeline`, label: "Timeline" },
];

/** The tab row: main tabs, then a More ▾ menu for the rest. A page under More shows its name on the menu button. */
function TabRow({ code, may, on, label }: { code: string; may: DeliveryRights; on?: ProgramTab; label?: string }) {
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

const TAB_TITLE: Record<string, string> = { overview: "Overview", tasks: "Plan Grid", milestones: "Milestones", timeline: "Timeline" };

/**
 * The one program header on every program page (Manas 19 Dec: "make top navigation bar consistent in every tab"):
 * program number and code, the tab row with the active tab, an optional sub-page title and ⓘ hint, then the page's own
 * buttons and the Manage ▾ menu on the right, all on one slim line.
 */
export async function ProgramTabs({ program, may, on, title, actions, hint }: {
  program: Pick<Program, "id" | "code" | "number" | "name">; may?: DeliveryRights; on?: ProgramTab; title?: React.ReactNode; actions?: React.ReactNode; hint?: string;
}) {
  const user = await requireUser();
  const role = roleIn(user, program.id);
  const rights = may ?? (role ? deliveryRights(role, await settingsOf(program.id)) : null);
  const canImport = !!role && canImportPlan(role);
  const canManage = !!role && canManageProgram(role);
  const canLog = await canSeeProjectLog(user, program.id);
  const canClone = canCloneProgram(user.orgRole);
  const label = on ? (TAB_TITLE[on] ?? SECTION_LABEL[on as Section]) : "";
  return (
    <div className="phead">
      <h1 className="sr-only">{typeof title === "string" ? title : label} · {program.code}</h1>
      <span className="phead-prog" title={`${program.number} · ${program.name}`}>{program.number} · {program.code}</span>
      {rights && <TabRow code={program.code} may={rights} on={on} label={`${program.code} sections`} />}
      {title && <span className="phead-title">› {title}</span>}
      {hint && <span className="phead-hint" title={hint} aria-label={hint}>ⓘ</span>}
      <span className="phead-actions">
        {actions}
        <ProgramMore code={program.code} number={program.number} canImport={canImport} canManage={canManage} canLog={canLog} canClone={canClone} />
      </span>
    </div>
  );
}
/** Same header, by its descriptive name. */
export const ProgramHeader = ProgramTabs;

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
