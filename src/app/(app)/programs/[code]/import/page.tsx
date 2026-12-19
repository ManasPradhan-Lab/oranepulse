import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canImportPlan, roleIn } from "@/lib/permissions";
import { uploadImport } from "@/server/import/actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Import Plan · Orane Pulse" };

export default async function ImportPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; kind?: string }> }) {
  const { code } = await params;
  const { e, kind } = await searchParams;
  const tpl = kind === "TASK_TEMPLATE";
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code } });
  const role = p ? roleIn(user, p.id) : null;
  if (!p || !role) notFound();
  if (!canImportPlan(role)) return <p className="notice bad">Only Program, Delivery or Portfolio Managers and Admin can import a plan.</p>;
  const jobs = await db.importJob.findMany({ where: { programId: p.id }, include: { createdBy: true }, orderBy: { createdAt: "desc" }, take: 10, omit: { parsed: true } });
  const taskCount = await db.task.count({ where: { module: { stream: { programId: p.id } } } });
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › Import Plan</div>
      <h1>Import Plan into {p.number} · {p.name}</h1>
      {e && <p className="notice bad">{e.slice(0, 300)}</p>}
      {(
        <section className="widget">
          <header>Update the Whole Programme in Excel</header>
          <div className="form-row" style={{ alignItems: "center" }}>
            <a className="btn primary" href={`/api/import/export?program=${encodeURIComponent(p.code)}`} download>Download Whole Programme</a>
            <span className="muted small">
              One .xlsx with {taskCount > 0 ? <>all {taskCount} plan rows</> : <>the plan (no tasks yet, so the Tasks sheet is empty and ready to fill)</>} plus Streams, Modules, Milestones, Team and Custom Fields; each row keeps its Pulse ID.
              Edit it, add rows, then upload it below as a <b>Master Template</b>: rows are updated by Pulse ID (no duplicates) and you see every change before saving.
            </span>
          </div>
        </section>
      )}
      <section className="widget">
        <header>1. Choose the File</header>
        <form action={uploadImport} className="stack">
          <input type="hidden" name="program" value={p.code} />
          <div className="radio-cards">
            <label><input type="radio" name="kind" value="EEP_WORKBOOK" defaultChecked={!tpl} />
              <span><b>Programme Workbook</b><br /><span className="muted small">The consolidated Excel plan with one &quot;Plan – Module&quot; sheet per module, plus Gaps, Dependencies, Risks, Open Items, Deliverables, RICEFW Register, Resources and Milestone Definitions (the EEP layout).</span></span>
            </label>
            <label><input type="radio" name="kind" value="TASK_TEMPLATE" defaultChecked={tpl} />
              <span><b>Master Template</b><br /><span className="muted small">Program and financials, Streams, Modules, Milestones, Team, Resources and Tasks sheets, filled with this program&apos;s current setup (the same columns as Program Setup). Required columns are marked *. You check a preview and Approve before anything is saved. <a href={`/api/import/template?program=${encodeURIComponent(p.code)}`}>Download Master Template</a></span></span>
            </label>
          </div>
          <label className="field">Excel File (.xlsx, up to 25 MB)<input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required /></label>
          <p className="muted small">
            Nothing is saved yet: the next screen shows what was found and any data problems. {taskCount > 0 && <>This program already has {taskCount} plan rows. Rows from an earlier import of the same workbook are updated (their reference numbers stay); new rows are added.</>}
          </p>
          <div><SubmitButton pending="Reading the workbook…">Read File</SubmitButton></div>
        </form>
      </section>
      <section className="widget">
        <header>Recent Imports</header>
        <table>
          <thead><tr><th>File</th><th>Type</th><th>Status</th><th>By</th><th>On</th></tr></thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id}>
                <td><Link href={`/programs/${p.code}/import/${j.id}`}>{j.fileName}</Link></td>
                <td>{j.kind === "EEP_WORKBOOK" ? "Programme Workbook" : "Master Template"}</td>
                <td><span className={`loz ${j.status === "COMMITTED" ? "done" : j.status === "FAILED" ? "late" : j.status === "PREVIEW" ? "prog" : "todo"}`}>{j.status}</span></td>
                <td>{j.createdBy.name}</td><td>{formatDate(j.createdAt)}</td>
              </tr>
            ))}
            {!jobs.length && <tr><td colSpan={5} className="muted">No imports yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
