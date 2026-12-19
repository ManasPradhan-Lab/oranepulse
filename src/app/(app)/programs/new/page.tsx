import { ShortCodeInput } from "@/components/ShortCodeInput";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canCloneProgram, canCreateProgram } from "@/lib/permissions";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions } from "@/server/masters/options";
import { createProgram } from "@/server/programs/actions";

export const metadata = { title: "New Program · Orane Pulse" };

export default async function NewProgram({ searchParams }: { searchParams: Promise<{ e?: string; name?: string; code?: string; customer?: string }> }) {
  const user = await requireUser();
  if (!canCreateProgram(user.orgRole)) redirect("/programs");
  const { e, name = "", code = "", customer = "" } = await searchParams;
  const [types, portfolios, customers] = await Promise.all([
    db.projectType.findMany({ orderBy: { digit: "asc" } }),
    db.portfolio.findMany({ where: { active: true }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true } }),
  ]);
  const currencies = await getOptions("currency");
  const cloneable = canCloneProgram(user.orgRole)
    ? await db.program.findMany({ where: { closedAt: null }, orderBy: { number: "asc" }, select: { code: true, number: true, name: true } })
    : [];
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / New Program</div>
      <div className="page-head"><h1>New Program</h1></div>
      <section className="widget">
        {e && <p className="notice err">{e.slice(0, 200)}</p>}
        <form action={createProgram} className="form-grid">
          <label>Program Name<input name="name" required defaultValue={name} placeholder="e.g. EEP SAP Programme" /></label>
          <label>Short Code<ShortCodeInput name="code" defaultValue={code} placeholder="Max 4" /></label>
          <label>Engagement Type
            <select name="digit" defaultValue="2">
              {types.map((t) => <option key={t.digit} value={t.digit}>{t.digit} · {t.name}</option>)}
            </select>
          </label>
          <label>Portfolio
            <select name="portfolioId" required>
              {portfolios.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Customer<input name="customer" list="customers" defaultValue={customer} placeholder="Type a name or pick one" /></label>
          <datalist id="customers">{customers.map((c) => <option key={c.name} value={c.name} />)}</datalist>
          <label>Currency<MasterSelect name="currency" options={currencies} current="USD" blank="" /></label>
          <DateInput name="start" label="Start " />
          <DateInput name="end" label="End " />
          <fieldset className="full master-box">
            <legend>Set Up Everything in One Go (Optional)</legend>
            <p className="small muted">Download the master template, fill its sheets in Excel (Program and financials, Streams, Modules, Milestones, Team, Resources and Tasks) and attach it here. After Create you see a preview of everything it will set up, and nothing is saved until you Approve.</p>
            <div className="form-row">
              <a className="btn" href="/api/import/template" download>Download Master Template</a>
              <label className="small">Filled Master Template (.xlsx)<input type="file" name="master" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" /></label>
            </div>
          </fieldset>
          <p className="small full">The project number is given automatically from the engagement type (2001, 2002… for Digital Transformation). Without a template, a short setup takes you through financials, documents, streams, modules, milestones, team and the plan.</p>
          <div className="full"><SubmitButton>Create Program</SubmitButton> <Link className="btn" href="/programs">Cancel</Link></div>
        </form>
      </section>
      {cloneable.length > 0 && (
        <section className="widget">
          <h3>Or Clone an Existing Program</h3>
          <p className="small muted">Copies its setup (streams, modules, milestones, team, settings) and, if you choose, its tasks with dates shifted to the new start. You pick the name, code and options on the next screen.</p>
          <form action="/programs/new/clone" method="get" className="form-row">
            <label className="small">Program to Clone
              <select name="from" required defaultValue="">
                <option value="" disabled>Pick a program</option>
                {cloneable.map((p) => <option key={p.code} value={p.code}>{p.number} · {p.code} · {p.name}</option>)}
              </select>
            </label>
            <button className="btn" type="submit">Clone…</button>
          </form>
        </section>
      )}
    </>
  );
}
