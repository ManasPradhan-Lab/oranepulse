import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProgram, roleIn } from "@/lib/permissions";
import { allSettings } from "@/lib/settings";
import { formatDate } from "@/lib/dates";
import { SubmitButton } from "@/components/SubmitButton";
import { closeProgram, saveSettings } from "@/server/programs/actions";

export const metadata = { title: "Program Settings · Orane Pulse" };

export default async function ProgramSettings({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; saved?: string; closed?: string }> }) {
  const { code } = await params;
  const { e, saved, closed } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canManageProgram(role)) redirect(`/programs/${p.code}`);
  const settings = await allSettings(p.id);
  const modules = [...new Set(settings.map((s) => s.def.module))];
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Settings</div>
      <div className="page-head"><h1>{p.number} · {p.name} · Settings</h1></div>
      <p className="muted small">Rules that can differ between programs. Anything not set uses the default shown. Field labels for the Plan Grid are under <Link href={`/programs/${p.code}/fields`}>Custom Fields</Link>.</p>
      {e && <p className="notice err">{e.slice(0, 200)}</p>}
      {saved && <p className="notice ok">{saved === "0" ? "No changes." : `Saved ${saved} change${saved === "1" ? "" : "s"}.`}</p>}
      {closed && <p className="notice ok">Program closed. {closed} Project Log entries were removed; the program&apos;s data is kept.</p>}
      <form action={saveSettings}>
        <input type="hidden" name="program" value={p.code} />
        {modules.map((m) => (
          <section className="widget" key={m}>
            <h3>{m}</h3>
            <div className="form-grid">
              {settings.filter((s) => s.def.module === m).map(({ def, value, isDefault }) => (
                <label key={def.key} title={def.key}>
                  <span>{def.label}{!isDefault && <em className="small muted"> · changed</em>}</span>
                  {def.type === "bool" ? (
                    <input type="checkbox" name={def.key} defaultChecked={value === true} />
                  ) : def.type === "select" ? (
                    <select name={def.key} defaultValue={String(value)}>{def.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  ) : def.type === "number" ? (
                    <input type="number" name={def.key} defaultValue={value == null ? "" : String(value)} min={def.min} max={def.max} step="any" placeholder={def.default === null ? "Not set" : undefined} />
                  ) : (
                    <input name={def.key} defaultValue={String(value ?? "")} />
                  )}
                  {def.help && <small className="muted">{def.help}</small>}
                </label>
              ))}
            </div>
          </section>
        ))}
        <SubmitButton>Save Settings</SubmitButton>
      </form>
      <section className="widget">
        <h3>Close Program</h3>
        {p.closedAt ? (
          <p>Closed on {formatDate(p.closedAt)}. Its Project Log was cleared; all program data is kept.</p>
        ) : (
          <form action={closeProgram} className="form-grid">
            <input type="hidden" name="program" value={p.code} />
            <p className="small full">Closing keeps every task, document and record, and removes this program&apos;s Project Log to save space. This cannot be undone.</p>
            <label>Type {p.code} to confirm<input name="confirm" autoComplete="off" /></label>
            <div className="full"><SubmitButton className="btn danger">Close Program</SubmitButton></div>
          </form>
        )}
      </section>
    </>
  );
}
