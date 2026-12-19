import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ALL_ROLES, canGrant, canManageProgram, roleIn, ROLE_LABEL } from "@/lib/permissions";
import { setupSteps } from "@/lib/setup";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";
import { saveProgramDetails } from "@/server/programs/actions";
import { addMember, addMilestone, addModule, addStream, removeMember, removeMilestone, removeStructure } from "@/server/programs/setup";

export const metadata = { title: "Program Setup · Orane Pulse" };

type SP = { step?: string; e?: string; new?: string; renamed?: string; saved?: string };

// Setup wizard: a new program goes Streams and Modules → Milestones → Team → Settings → Plan. Each step can be revisited.
export default async function Setup({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canManageProgram(role)) redirect(`/programs/${p.code}`);

  const [streams, milestones, members, customFields, tasks, settingsChanged] = await Promise.all([
    db.stream.findMany({ where: { programId: p.id }, orderBy: { id: "asc" }, include: { modules: { orderBy: { code: "asc" }, include: { _count: { select: { tasks: true } } } } } }),
    db.milestone.findMany({ where: { programId: p.id }, orderBy: [{ due: "asc" }, { code: "asc" }], include: { stream: { select: { name: true } }, _count: { select: { tasks: true } } } }),
    db.membership.findMany({ where: { programId: p.id }, include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { role: "asc" } }),
    db.customField.count({ where: { programId: p.id } }),
    db.task.count({ where: { module: { stream: { programId: p.id } } } }),
    db.programSetting.count({ where: { programId: p.id } }),
  ]);
  const customerName = p.customerId ? (await db.customer.findUnique({ where: { id: p.customerId }, select: { name: true } }))?.name ?? "" : "";
  const modules = streams.reduce((n, s) => n + s.modules.length, 0);
  const steps = setupSteps({ streams: streams.length, modules, milestones: milestones.length, members: members.length, customFields, tasks, settingsChanged });
  const firstOpen = steps.find((s) => !s.done && !s.optional)?.key ?? "plan";
  const cur = steps.find((s) => s.key === sp.step)?.key ?? firstOpen;
  const idx = steps.findIndex((s) => s.key === cur);
  const next = steps[idx + 1];
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  const grantable = ALL_ROLES.filter((r) => canGrant(granter, r, "ORANE") || canGrant(granter, r, "CUSTOMER") || canGrant(granter, r, "CONTRACTOR"));
  const leads = members.filter((m) => ["MODULE_LEAD", "DELIVERY_MGR", "PROGRAM_MGR"].includes(m.role));
  const hidden = <input type="hidden" name="program" value={p.code} />;
  const done = steps.filter((s) => s.done).length;

  let body: React.ReactNode = null;
  if (cur === "structure") {
    body = (
      <>
        <p className="small muted">Streams group modules, for example SAP Stabilisation › MM, EWM, PS. Weights are set later on the program page; Import Plan also creates them.</p>
        {streams.map((s) => (
          <div key={s.id} className="setup-block">
            <div className="row-between"><b>{s.name}</b>
              {!s.modules.length && <form action={removeStructure}>{hidden}<input type="hidden" name="kind" value="stream" /><input type="hidden" name="id" value={s.id} /><button className="btn sm">Remove</button></form>}
            </div>
            <table><tbody>{s.modules.map((m) => (
              <tr key={m.id}><td style={{ width: 90 }}><b>{m.code}</b></td><td>{m.name}</td><td className="small muted">{m._count.tasks} tasks</td>
                <td style={{ width: 90 }}>{!m._count.tasks && <form action={removeStructure}>{hidden}<input type="hidden" name="kind" value="module" /><input type="hidden" name="id" value={m.id} /><button className="btn sm">Remove</button></form>}</td></tr>))}
              {!s.modules.length && <tr><td className="small muted">No modules yet.</td></tr>}
            </tbody></table>
          </div>
        ))}
        <form action={addStream} className="form-row">{hidden}<input name="name" required placeholder="New stream, e.g. Digital Apps" aria-label="Stream name" /><SubmitButton>Add Stream</SubmitButton></form>
        {streams.length > 0 && (
          <form action={addModule} className="form-row">{hidden}
            <select name="streamId" aria-label="Stream">{streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <input name="code" required placeholder="Code, e.g. MM" maxLength={12} style={{ width: 110 }} aria-label="Module code" />
            <input name="name" required placeholder="Name, e.g. Materials Management" aria-label="Module name" />
            <select name="leadId" aria-label="Module Lead"><option value="">No lead yet</option>{leads.map((m) => <option key={m.userId} value={m.userId}>{m.user.name}</option>)}</select>
            <SubmitButton>Add Module</SubmitButton>
          </form>)}
      </>
    );
  } else if (cur === "milestones") {
    body = (
      <>
        <p className="small muted">Contract milestones with due dates and value. A milestone can belong to one stream or the whole program. Weights are set on the <Link href={`/programs/${p.code}/milestones`}>Milestones</Link> page.</p>
        <table>
          <thead><tr><th>Ref</th><th>Name</th><th>Stream</th><th>Due</th><th>Value ({p.currency})</th><th>Tasks</th><th /></tr></thead>
          <tbody>{milestones.map((m) => (
            <tr key={m.id}><td>{m.ref ?? m.code}</td><td>{m.name}</td><td>{m.stream?.name ?? "Whole Program"}</td><td>{m.due ? formatDate(m.due) : "–"}</td>
              <td>{m.value != null ? Number(m.value).toLocaleString() : "–"}</td><td>{m._count.tasks}</td>
              <td>{!m._count.tasks && <form action={removeMilestone}>{hidden}<input type="hidden" name="id" value={m.id} /><button className="btn sm">Remove</button></form>}</td></tr>))}
            {!milestones.length && <tr><td colSpan={7} className="small muted">No milestones yet.</td></tr>}
          </tbody>
        </table>
        <form action={addMilestone} className="form-row">{hidden}
          <input name="code" required placeholder="M1" maxLength={10} style={{ width: 80 }} aria-label="Milestone code" />
          <input name="name" required placeholder="Name, e.g. Blueprint Sign-Off" aria-label="Milestone name" />
          <select name="streamId" aria-label="Stream"><option value="">Whole Program</option>{streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <DateInput name="due" label="Due " />
          <input name="value" inputMode="decimal" placeholder={`Value (${p.currency})`} style={{ width: 130 }} aria-label="Value" />
          <SubmitButton>Add Milestone</SubmitButton>
        </form>
      </>
    );
  } else if (cur === "team") {
    body = (
      <>
        <p className="small muted">People who already have an account. Others use Request Access on the sign-in page, or Admin adds them. You can give: {grantable.map((r) => ROLE_LABEL[r]).join(", ")}.</p>
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
          <tbody>{members.map((m) => (
            <tr key={m.id}><td>{m.user.name}</td><td className="small">{m.user.email}</td><td>{ROLE_LABEL[m.role]}</td>
              <td>{m.userId !== user.id && grantable.includes(m.role) && <form action={removeMember}>{hidden}<input type="hidden" name="userId" value={m.userId} /><button className="btn sm">Remove</button></form>}</td></tr>))}
          </tbody>
        </table>
        <form action={addMember} className="form-row">{hidden}
          <input name="email" type="email" required placeholder="name@company.com" aria-label="Email" />
          <select name="role" defaultValue="ENGINEER" aria-label="Role">{grantable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          <SubmitButton>Add to Program</SubmitButton>
        </form>
      </>
    );
  } else if (cur === "fields") {
    body = (
      <>
        <p className="small muted">Optional. Every program starts with sensible defaults; change only what differs for this customer.</p>
        <ul className="setup-links">
          <li><Link href={`/programs/${p.code}/settings`}>Program Settings</Link><span className="small muted"> · attendance, Change Board limits, meetings, overheads, dependencies ({settingsChanged} changed)</span></li>
          <li><Link href={`/programs/${p.code}/fields`}>Custom Fields</Link><span className="small muted"> · up to 10 labelled fields such as RICEFW ID or Dev ID ({customFields} in use)</span></li>
        </ul>
      </>
    );
  } else {
    body = (
      <>
        <p className="small muted">Bring the plan in from Excel (the template carries your custom fields), or build it row by row in the Plan Grid.</p>
        <div className="form-row">
          <Link className="btn primary" href={`/programs/${p.code}/import`}>Import Plan From Excel</Link>
          <a className="btn" href={`/api/import/template?program=${encodeURIComponent(p.code)}`}>Download Template</a>
          <Link className="btn" href={`/programs/${p.code}/grid`}>Open Plan Grid</Link>
        </div>
        {tasks > 0 && <p className="notice ok">{tasks.toLocaleString()} tasks in the plan. <Link href={`/programs/${p.code}`}>Go to the program</Link>.</p>}
      </>
    );
  }

  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Setup</div>
      <div className="page-head"><h1>{p.number} · {p.name}: Setup</h1><span className="small muted">{done} of {steps.length} steps done</span></div>
      {sp.new && <p className="notice ok">Program {p.number} created. Set it up in a few steps; you can skip any and come back from the program page.</p>}
      {sp.e && <p className="notice err">{sp.e.slice(0, 200)}</p>}
      {sp.renamed && <p className="notice ok">Program details saved.</p>}
      <details className="widget setup-rename" open={!!sp.new}>
        <summary><b>Program Name and Code</b> <span className="small muted">{p.name} · {p.code} · number {p.number} (never changes)</span></summary>
        <form action={saveProgramDetails} className="form-row" style={{ marginTop: 10 }}>
          <input type="hidden" name="program" value={p.code} /><input type="hidden" name="from" value="setup" />
          <input type="hidden" name="portfolioId" value={p.portfolioId} /><input type="hidden" name="currency" value={p.currency} />
          <input type="hidden" name="customer" value={customerName} />
          <input type="hidden" name="start" value={p.start ? p.start.toISOString().slice(0, 10) : ""} /><input type="hidden" name="end" value={p.end ? p.end.toISOString().slice(0, 10) : ""} />
          <label className="small">Name <input name="name" required defaultValue={p.name} maxLength={120} style={{ minWidth: 280 }} /></label>
          <label className="small">Short Code <input name="newCode" required defaultValue={p.code} maxLength={20} style={{ width: 120 }} /></label>
          <SubmitButton>Rename</SubmitButton>
          <Link className="small" href={`/programs/${p.code}/settings#details`}>More details (customer, dates, currency)</Link>
        </form>
      </details>
      <div className="setup">
        <ol className="setup-steps">
          {steps.map((s, i) => (
            <li key={s.key} className={`${s.key === cur ? "on" : ""} ${s.done ? "done" : ""}`}>
              <Link href={`/programs/${p.code}/setup?step=${s.key}`}>
                <span className="setup-n" aria-hidden>{s.done ? "✓" : i + 1}</span>
                <span><b>{s.title}</b>{s.optional && <span className="small muted"> (optional)</span>}<br /><span className="small muted">{s.hint}</span></span>
              </Link>
            </li>))}
        </ol>
        <section className="widget setup-body">
          <header>{idx + 1}. {steps[idx].title}</header>
          {body}
          <div className="setup-nav">
            {idx > 0 && <Link className="btn" href={`/programs/${p.code}/setup?step=${steps[idx - 1].key}`}>Back</Link>}
            <span className="grow" />
            {next ? <Link className="btn primary" href={`/programs/${p.code}/setup?step=${next.key}`}>Next: {next.title}</Link>
              : <Link className="btn primary" href={`/programs/${p.code}`}>Finish</Link>}
          </div>
        </section>
      </div>
    </>
  );
}
