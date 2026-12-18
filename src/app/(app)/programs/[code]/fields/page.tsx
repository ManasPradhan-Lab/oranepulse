import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProgram, roleIn } from "@/lib/permissions";
import { SubmitButton } from "@/components/SubmitButton";
import { saveCustomFields } from "@/server/programs/actions";

export const metadata = { title: "Custom Fields · Orane Pulse" };

// Up to 10 custom fields per program with their own labels (Manas, 18 Dec brain dump: RICEFW ID, Dev ID ...).
// They show as Plan Grid columns (Columns menu), in the task import (by label) and on the task page.
export default async function CustomFields({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { code } = await params;
  const { e, saved } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canManageProgram(role)) redirect(`/programs/${p.code}`);
  const fields = new Map((await db.customField.findMany({ where: { programId: p.id } })).map((f) => [f.slot, f]));
  const used = await db.$queryRaw<{ k: string; n: bigint }[]>`
    select k, count(*)::bigint as n from "Task" t join "Module" m on m.id = t."moduleId" join "Stream" s on s.id = m."streamId",
    jsonb_object_keys(case when jsonb_typeof(t.custom) = 'object' then t.custom else '{}'::jsonb end) k
    where s."programId" = ${p.id} group by k`;
  const count = new Map(used.map((u) => [u.k, Number(u.n)]));
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / <Link href={`/programs/${p.code}/settings`}>Settings</Link> / Custom Fields</div>
      <div className="page-head"><h1>{p.number} · Custom Fields</h1></div>
      <p className="muted small">Up to 10 fields with your own labels, such as RICEFW ID or Dev ID. They appear as Plan Grid columns (Columns menu), on each task and in the task import, where a column with the same label fills the field. Clearing a label hides the field; its values stay on the tasks.</p>
      {e && <p className="notice err">{e.slice(0, 200)}</p>}
      {saved && <p className="notice ok">{saved === "0" ? "No changes." : `Saved ${saved} change${saved === "1" ? "" : "s"}.`}</p>}
      <form action={saveCustomFields} className="widget">
        <input type="hidden" name="program" value={p.code} />
        <table>
          <thead><tr><th>#</th><th>Label</th><th>Type</th><th>Tasks With a Value</th></tr></thead>
          <tbody>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((slot) => {
              const f = fields.get(slot);
              return (
                <tr key={slot}>
                  <td>{slot}</td>
                  <td><input name={`label${slot}`} defaultValue={f?.label ?? ""} maxLength={40} placeholder="Not used" aria-label={`Field ${slot} label`} /></td>
                  <td><select name={`type${slot}`} defaultValue={f?.type ?? "text"} aria-label={`Field ${slot} type`}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option></select></td>
                  <td className="muted">{count.get(String(slot)) ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div><SubmitButton>Save Fields</SubmitButton></div>
      </form>
    </>
  );
}
