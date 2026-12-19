import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canCloneProgram } from "@/lib/permissions";
import { CLONE_DEFAULTS } from "@/lib/clone";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";
import { cloneProgram } from "@/server/programs/clone";

export const metadata = { title: "Clone Program · Orane Pulse" };

/** First free code: EEP -> EEP2, EEP3… */
async function freeCode(code: string) {
  const taken = new Set((await db.program.findMany({ where: { code: { startsWith: code } }, select: { code: true } })).map((p) => p.code));
  for (let i = 2; i < 100; i++) if (!taken.has(`${code}${i}`.slice(0, 20))) return `${code}${i}`.slice(0, 20);
  return "";
}

export default async function CloneProgramPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ e?: string; name?: string; code?: string }> }) {
  const { code } = await params;
  const user = await requireUser();
  const p = await db.program.findUnique({
    where: { code },
    include: { customer: true, streams: { include: { _count: { select: { modules: true } } } }, _count: { select: { milestones: true, memberships: true, customFields: true } } },
  });
  if (!p) notFound();
  if (!canCloneProgram(user.orgRole)) redirect(`/programs/${encodeURIComponent(code)}`);
  const q = await searchParams;
  const [types, customers, tasks] = await Promise.all([
    db.projectType.findMany({ orderBy: { digit: "asc" } }),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true } }),
    db.task.count({ where: { module: { stream: { programId: p.id } } } }),
  ]);
  const suggested = q.code ?? (await freeCode(p.code));
  const modules = p.streams.reduce((n, s) => n + s._count.modules, 0);
  const d = CLONE_DEFAULTS;
  const digit = Math.floor(p.number / 1000);

  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › Clone</div>
      <div className="page-head"><h1>Clone {p.number} · {p.name}</h1></div>
      <section className="widget">
        {q.e && <p className="notice err">{q.e.slice(0, 200)}</p>}
        <p className="small">
          The new program gets the next free project number and a copy of this program&apos;s setup: {p.streams.length} streams, {modules} modules, {p._count.milestones} milestones,
          settings, {p._count.customFields} custom fields, item lifecycles, escalation rules and shared Plan Grid views. Below you choose what else comes with it.
          Requirements, gaps, risks, dependencies, documents, meetings, tickets, finance and the Project Log are not copied. {p.code} itself is not changed.
        </p>
        <form action={cloneProgram} className="form-grid">
          <input type="hidden" name="program" value={p.code} />
          <label>New Program Name<input name="name" required defaultValue={q.name ?? `${p.name} (Copy)`} /></label>
          <label>New Short Code<input name="code" required defaultValue={suggested} maxLength={20} /></label>
          <label>Engagement Type
            <select name="digit" defaultValue={String(digit)}>
              {types.map((t) => <option key={t.digit} value={t.digit}>{t.digit} · {t.name}</option>)}
            </select>
          </label>
          <label>Customer<input name="customer" list="customers" defaultValue={p.customer?.name ?? ""} placeholder="Type a name or pick one" /></label>
          <datalist id="customers">{customers.map((c) => <option key={c.name} value={c.name} />)}</datalist>
          <DateInput name="start" label="New Start Date " />
          <p className="small">{p.code} starts {p.start ? formatDate(p.start) : "on its first planned date"}. Leave the new start blank to keep the same dates.</p>

          <fieldset className="full">
            <legend>What to Copy</legend>
            <label><input type="checkbox" name="tasks" defaultChecked={d.tasks} /> Plan: all {tasks.toLocaleString()} tasks and sections, with their task dependencies and links</label>
            <label><input type="checkbox" name="resetProgress" defaultChecked={d.resetProgress} /> Start fresh: every task Not Started at 0%, no actual dates, milestone status cleared</label>
            <label><input type="checkbox" name="team" defaultChecked={d.team} /> Team: the {p._count.memberships} members with their roles, and module leads</label>
            <label><input type="checkbox" name="assignees" defaultChecked={d.assignees} /> Task owners and assignees (only with Team)</label>
          </fieldset>
          <fieldset className="full">
            <legend>Dates</legend>
            <label><input type="radio" name="dates" value="shift" defaultChecked={d.dates === "shift"} /> Move all dates by the gap between {p.code}&apos;s start and the new start date</label>
            <label><input type="radio" name="dates" value="keep" defaultChecked={d.dates === "keep"} /> Keep the same dates</label>
            <label><input type="radio" name="dates" value="clear" defaultChecked={d.dates === "clear"} /> Clear planned dates and milestone due dates</label>
          </fieldset>
          <p className="small full">Task numbers keep their sequence under the new project number ({p.number}-TSK-0042 becomes NNNN-TSK-0042), and the clone is recorded in its Project Log.</p>
          <div className="full"><SubmitButton>Clone Program</SubmitButton> <Link className="btn" href={`/programs/${p.code}`}>Cancel</Link></div>
        </form>
      </section>
    </>
  );
}
