import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canImportPlan, roleIn } from "@/lib/permissions";
import { uploadImport } from "@/server/import/actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Update Plan · Orane Pulse" };

/** Update Plan (Manas, 19 Dec): upload the edited Download Plan file; it is validated and the changes are shown before saving. */
export default async function UpdatePlanPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string }> }) {
  const { code } = await params;
  const { e } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code } });
  const role = p ? roleIn(user, p.id) : null;
  if (!p || !role) notFound();
  if (!canImportPlan(role)) return <p className="notice bad">Only Program, Delivery or Portfolio Managers and Admin can update the plan from Excel.</p>;
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › Update Plan</div>
      <h1>Update Plan of {p.number} · {p.name}</h1>
      {e && <p className="notice bad">{e.slice(0, 300)}</p>}
      <section className="widget">
        <header>Upload the Edited Plan</header>
        <form action={uploadImport} className="stack">
          <input type="hidden" name="program" value={p.code} />
          <input type="hidden" name="kind" value="TASK_TEMPLATE" />
          <input type="hidden" name="from" value="update" />
          <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li><a href={`/api/import/export?program=${encodeURIComponent(p.code)}`} download>Download Plan</a> (or use a file you downloaded before).</li>
            <li>Change it in Excel: pick values from the dropdowns, add rows (leave Pulse ID blank on new rows).</li>
            <li>Upload it here. Pulse checks every row first; nothing is saved until the file has no errors and you approve the changes.</li>
          </ol>
          <label className="field">Plan File (.xlsx, up to 25 MB)<input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required /></label>
          <div><SubmitButton pending="Checking the file…">Validate File</SubmitButton></div>
        </form>
      </section>
    </>
  );
}
