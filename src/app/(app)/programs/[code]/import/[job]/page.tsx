import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canImportPlan, roleIn } from "@/lib/permissions";
import { cancelImport, commitImport } from "@/server/import/actions";
import type { ParsedProgram } from "@/server/import/eepWorkbook";
import { SubmitButton } from "@/components/SubmitButton";
import type { ChangePreview } from "@/server/import/diff";

export const metadata = { title: "Import Preview · Orane Pulse" };

const LABELS: Record<string, string> = {
  streams: "Streams", modules: "Modules", milestones: "Milestones", sections: "Sections", tasks: "Tasks", devObjects: "RICEFW Objects", gaps: "Gaps (Requirements)",
  dependencies: "Dependencies", risks: "Risks", openItems: "Open Items / Decisions", deliverables: "Deliverables", scopeItems: "Scope Items", resources: "Resources", members: "Team Members",
};

export default async function ImportJobPage({ params }: { params: Promise<{ code: string; job: string }> }) {
  const { code, job: id } = await params;
  const user = await requireUser();
  const job = await db.importJob.findUnique({ where: { id }, include: { program: true, createdBy: true } });
  if (!job?.program || job.program.code !== code) notFound();
  const role = roleIn(user, job.program.id);
  if (!role || !canImportPlan(role)) notFound();
  const p = job.program;
  const summary = job.summary as Record<string, number>;
  const issues = Object.entries(job.issues as Record<string, number>).sort((a, b) => b[1] - a[1]);
  const parsed = job.status === "PREVIEW" ? (job.parsed as unknown as ParsedProgram) : null;
  const sample = parsed?.tasks.filter((t) => t.kind === "TASK").slice(0, 12) ?? [];
  const result = job.result as { created: Record<string, number>; updated: Record<string, number>; notInWorkbook: number; ms: number; team?: { added: number; skipped: string[] } } | null;
  const existingTasks = job.status === "PREVIEW" ? await db.task.count({ where: { module: { stream: { programId: p.id } } } }) : 0;

  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › <Link href={`/programs/${p.code}/import`}>Import Plan</Link> › {job.fileName}</div>
      <h1>{job.status === "PREVIEW" ? "2. Check and Confirm" : job.status === "COMMITTED" ? "Import Done" : job.status === "FAILED" ? "Import Failed" : "Import"}</h1>
      <p className="muted">{job.fileName} · {job.kind === "EEP_WORKBOOK" ? "Programme Workbook" : "Pulse Task Template"} · uploaded by {job.createdBy.name} on {formatDate(job.createdAt)}{parsed?.reportDate ? ` · report date in file ${formatDate(parsed.reportDate)}` : ""}</p>

      {job.status === "COMMITTED" && result && (
        <div className="notice good">
          Saved into {p.number} · {p.name} in {Math.round(result.ms / 1000)} s. <Link href={`/programs/${p.code}`}>Open the Program</Link> · <Link href={`/programs/${p.code}/grid`}>Open the Plan Grid</Link>
          {result.team && <><br />Team: {result.team.added} added to the program.{result.team.skipped.length > 0 && <> Not added: {result.team.skipped.join("; ")}.</>}</>}
          {result.notInWorkbook > 0 && <><br />{result.notInWorkbook} plan rows already in Pulse are not in this file; they were left as they are.</>}
        </div>
      )}
      {job.status === "FAILED" && <div className="notice bad">Nothing was saved: {job.error}</div>}
      {job.status === "RUNNING" && <div className="notice">Saving… refresh in a moment.</div>}
      {job.status === "CANCELLED" && <div className="notice">Cancelled. Nothing was saved.</div>}

      <div className="tiles">
        {Object.entries(LABELS).map(([k, label]) => (
          <div className="tile" key={k}>
            <label>{label}</label><b>{(summary[k] ?? 0).toLocaleString("en-IN")}</b>
            {result && <span>{result.created[k === "devObjects" || k === "sections" ? "tasks" : k] !== undefined && k !== "devObjects" && k !== "sections" ? `${result.created[k] ?? 0} new · ${result.updated[k] ?? 0} updated` : ""}</span>}
          </div>
        ))}
      </div>

      {issues.length > 0 && (
        <section className="widget">
          <header>Data Checks <span className="muted">({issues.reduce((a, [, n]) => a + n, 0)} rows to look at; the import still works)</span></header>
          <table><tbody>{issues.map(([k, n]) => <tr key={k}><td>{k}</td><td style={{ width: 80 }}>{n}</td></tr>)}</tbody></table>
        </section>
      )}

      {parsed?.preview && <ChangesPreview pv={parsed.preview} />}

      {parsed && (
        <>
          {!parsed.preview && <section className="widget">
            <header>First Rows</header>
            <table>
              <thead><tr><th>Module</th><th>Task</th><th>Owner</th><th>MS</th><th>Planned Start</th><th>Planned End</th><th>%</th><th>Status</th><th>Gaps</th></tr></thead>
              <tbody>
                {sample.map((t) => (
                  <tr key={t.key}>
                    <td>{t.moduleCode}</td><td>{t.title}</td><td>{t.ownerName}</td><td>{t.milestoneCode}</td>
                    <td>{formatDate(t.plannedStart)}</td><td>{formatDate(t.plannedEnd)}</td><td>{Math.round(t.pct * 100)}%</td>
                    <td>{t.status.replace("_", " ")}</td><td className="small">{t.gapCodes.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>}
          <section className="widget">
            <header>Streams and Modules</header>
            <table>
              <thead><tr><th>Stream</th><th>Weight</th><th>Modules</th></tr></thead>
              <tbody>
                {parsed.streams.map((s) => (
                  <tr key={s.key}><td>{s.name}</td><td>{s.weightPct}%</td>
                    <td className="small">{parsed.modules.filter((m) => m.streamKey === s.key).map((m) => `${m.code} (${parsed.tasks.filter((t) => t.moduleCode === m.code && t.kind === "TASK").length})`).join(" · ")}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="widget">
            <header>Confirm</header>
            {existingTasks > 0 && <p className="notice">{p.code} already has {existingTasks} plan rows. Rows this file imported before are updated with the file&apos;s values; everything else stays.</p>}
            <div className="form-row">
              <form action={commitImport}><input type="hidden" name="id" value={job.id} /><SubmitButton pending="Saving… this can take a minute">Import into {p.code}</SubmitButton></form>
              <form action={cancelImport}><input type="hidden" name="id" value={job.id} /><button className="btn">Cancel</button></form>
            </div>
          </section>
        </>
      )}
    </>
  );
}

const asDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v);
const PREVIEW_LABEL = { tasks: "Tasks and Sections", streams: "Streams", modules: "Modules", milestones: "Milestones", team: "Team" } as const;

/** What saving this file would change, row by row (template and whole-programme uploads). Nothing is saved yet. */
function ChangesPreview({ pv }: { pv: ChangePreview }) {
  const total = Object.values(pv.counts).reduce((a, c) => a + c.new + c.changed, 0);
  return (
    <section className="widget">
      <header>Changes to Save <span className="muted">({total ? `${total} rows new or changed` : "nothing changes"}; nothing is saved until you confirm)</span></header>
      <table>
        <thead><tr><th></th><th>New</th><th>Changed</th><th>Unchanged</th></tr></thead>
        <tbody>
          {(Object.keys(PREVIEW_LABEL) as (keyof typeof PREVIEW_LABEL)[]).filter((k) => pv.counts[k].new + pv.counts[k].changed + pv.counts[k].same > 0).map((k) => (
            <tr key={k}><td>{PREVIEW_LABEL[k]}</td><td>{pv.counts[k].new}</td><td>{pv.counts[k].changed}</td><td>{pv.counts[k].same}</td></tr>
          ))}
        </tbody>
      </table>
      {pv.notInFile > 0 && <p className="muted small">{pv.notInFile} plan rows in Pulse are not in this file. They stay as they are (nothing is deleted).</p>}
      {pv.rows.length > 0 && (
        <table>
          <thead><tr><th style={{ width: 90 }}></th><th style={{ width: 130 }}>Ref</th><th>Row</th><th>Field</th><th>Now</th><th>In the File</th></tr></thead>
          <tbody>
            {pv.rows.flatMap((r, i) => (r.changes.length ? r.changes : [{ field: "", from: "", to: "" }]).map((c, k) => (
              <tr key={`${i}-${k}`}>
                {k === 0 && <td rowSpan={Math.max(1, r.changes.length)}><span className={`loz ${r.action === "NEW" ? "done" : "prog"}`}>{r.action === "NEW" ? "New" : "Changed"}</span> <span className="small muted">{r.what}</span></td>}
                {k === 0 && <td rowSpan={Math.max(1, r.changes.length)} className="small">{r.ref}</td>}
                {k === 0 && <td rowSpan={Math.max(1, r.changes.length)}>{r.title}</td>}
                <td className="small">{c.field}</td><td className="small muted">{asDate(c.from)}</td><td className="small"><b>{asDate(c.to)}</b></td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
      {pv.more > 0 && <p className="muted small">…and {pv.more} more new or changed rows, not listed here.</p>}
    </section>
  );
}
