import { ShortCodeInput } from "@/components/ShortCodeInput";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ALL_ROLES, AREAS, AREA_LABEL, canEdit, canGrant, canManageProgram, canSeeMoney, isCustomer, level, roleIn, ROLE_LABEL, type Level } from "@/lib/permissions";
import { setupSteps, STEP_ALIAS, type SetupKey } from "@/lib/setup";
import { allSettings } from "@/lib/settings";
import { PAYMENT_MODELS, planBilling, type PaymentModel } from "@/lib/billingPlan";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";
import { saveProgramDetails } from "@/server/programs/actions";
import { setMemberRole, setModuleLeads, uploadSetupDocument } from "@/server/programs/setup";
import { currentRows } from "@/server/programs/setupGrid";
import { SetupGrid } from "@/components/SetupGrid";
import { TeamGrid, type TeamMember, type TeamPerson } from "@/components/TeamGrid";
import { StructureView } from "@/components/StructureTree";
import { WizardNav } from "@/components/WizardNav";
import { setupRollup, type Stat } from "@/lib/setupRollup";
import { addPaymentLine, createBillingPlan, removePaymentLine, saveFinancial } from "@/server/programs/financial";
import { MasterSelect } from "@/components/masters/MasterSelect";
import { getOptions } from "@/server/masters/options";

export const metadata = { title: "Program Setup · Orane Pulse" };

type SP = { step?: string; mode?: string; e?: string; new?: string; renamed?: string; saved?: string; fsaved?: string; planned?: string; uploaded?: string };

const PAY_KEYS = new Set(["finance.paymentModel", "finance.advancePct", "finance.retentionPct", "finance.paymentTermsDays", "finance.oneTimeOn", "finance.oneTimeDate"]);
const KEY_ROLES: { role: Role; why: string }[] = [
  { role: "PROGRAM_MGR", why: "Runs the program; edits setup, plan and money" },
  { role: "DELIVERY_MGR", why: "Day-to-day delivery across streams" },
  { role: "CUST_SPONSOR", why: "Customer side; approves sign-offs and big CRs" },
  { role: "CUST_PM", why: "Customer side; dependencies, UAT, CR approval" },
];
const LEVEL_WORD: Record<Level, string> = { E: "Edit", A: "Approve", V: "View", O: "Own Items", "-": "–" };

// Program setup in two ways over the same categories (Manas 19 Dec): Tabs to jump to any part, or a Wizard that walks
// them in order with Back and Next. Master → Financial → Team → Roles → Settings → Plan.
export default async function Setup({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  const role = roleIn(user, p.id);
  if (!role || !canManageProgram(role)) redirect(`/programs/${p.code}`);
  const money = canSeeMoney(role);
  const moneyEdit = money && canEdit(role, "PNL");

  const [streams, milestones, members, customFields, tasks, settingRows, billing, finance, portfolios, customers, settings] = await Promise.all([
    db.stream.findMany({ where: { programId: p.id }, orderBy: { id: "asc" }, include: { modules: { orderBy: { code: "asc" }, include: { _count: { select: { tasks: true } } } } } }),
    db.milestone.findMany({ where: { programId: p.id }, orderBy: [{ due: "asc" }, { code: "asc" }], include: { stream: { select: { name: true } }, _count: { select: { tasks: true } } } }),
    db.membership.findMany({ where: { programId: p.id }, include: { user: { select: { id: true, name: true, email: true, orgRole: true } } }, orderBy: { role: "asc" } }),
    db.customField.count({ where: { programId: p.id } }),
    db.task.count({ where: { module: { stream: { programId: p.id } } } }),
    db.programSetting.findMany({ where: { programId: p.id }, select: { key: true } }),
    money ? db.billingEvent.findMany({ where: { programId: p.id }, orderBy: { due: "asc" } }) : Promise.resolve([]),
    db.programFinance.findUnique({ where: { programId: p.id } }),
    db.portfolio.findMany({ where: { OR: [{ active: true }, { id: p.portfolioId }] }, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true } }),
    allSettings(p.id),
  ]);
  const docCount = await db.document.count({ where: { programId: p.id } });
  const currencies = await getOptions("currency");
  const setting = (k: string) => settings.find((s) => s.def.key === k)?.value;
  const model = String(setting("finance.paymentModel") ?? "MILESTONE") as PaymentModel;
  const settingsChanged = settingRows.filter((r) => !PAY_KEYS.has(r.key)).length;
  const customerName = p.customerId ? (await db.customer.findUnique({ where: { id: p.customerId }, select: { name: true } }))?.name ?? "" : "";
  const modules = streams.flatMap((s) => s.modules.map((m) => ({ ...m, stream: s.name })));
  const steps = setupSteps({
    streams: streams.length, modules: modules.length, milestones: milestones.length, members: members.length, customFields, tasks, settingsChanged,
    contractValue: p.contractValue != null, billingLines: billing.length, paymentModel: model,
    programManagers: members.filter((m) => m.role === "PROGRAM_MGR").length, modulesWithoutLead: modules.filter((m) => !m.leadId && !m.parentId).length,
    documents: docCount, detailsSet: !!(p.customerId && p.start && p.end),
  });
  const required = steps.filter((s) => !s.optional);
  const firstOpen = required.find((s) => !s.done)?.key ?? "plan";
  const wanted = (sp.step && (STEP_ALIAS[sp.step] ?? sp.step)) as SetupKey | undefined;
  const cur = steps.find((s) => s.key === wanted)?.key ?? firstOpen;
  const idx = steps.findIndex((s) => s.key === cur);
  const next = steps[idx + 1];
  const wizNav = () => <WizardNav back={idx > 0 ? href(steps[idx - 1].key) : undefined} next={next ? href(next.key) : undefined}
    nextLabel={next ? `${steps[idx].done || steps[idx].optional ? "Next" : "Skip for Now"}: ${next.title}` : ""} finish={`/programs/${p.code}`}
    canSave={["master", "financial", "team", "roles", "streams", "modules", "milestones"].includes(cur)} />;
  // New or unfinished programs start in the wizard; set-up ones open as tabs. The toggle switches either way.
  const mode: "tabs" | "wizard" = sp.mode === "wizard" || sp.mode === "tabs" ? sp.mode : sp.new || required.some((s) => !s.done) ? "wizard" : "tabs";
  const href = (step: string, m: string = mode) => `/programs/${p.code}/setup?step=${step}&mode=${m}`;
  const granter: Role = role === "CEO" ? "ADMIN" : role;
  const grantable = ALL_ROLES.filter((r) => canGrant(granter, r, "ORANE") || canGrant(granter, r, "CUSTOMER") || canGrant(granter, r, "CONTRACTOR"));
  const hidden = <><input type="hidden" name="program" value={p.code} /><input type="hidden" name="mode" value={mode} /></>;
  const done = steps.filter((s) => s.done).length;
  const cur$ = (n: number | null | undefined) => (n == null ? "–" : `${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
  const sideOf = (r: Role) => (isCustomer(r) ? "CUSTOMER" : r === "CONTRACTOR" ? "CONTRACTOR" : "ORANE");

  let body: React.ReactNode = null;
  if (cur === "master") {
    body = (
      <>
        <h3 className="setup-h">Program Details</h3>
        <form action={saveProgramDetails} data-wizard-save>
          {hidden}<input type="hidden" name="from" value="setup" />
          <div className="form-grid">
            <label><span>Program Name</span><input name="name" required defaultValue={p.name} maxLength={120} /></label>
            <label><span>Short Code</span><ShortCodeInput name="newCode" defaultValue={p.code} current={p.code} />
              <small className="muted">Used in links. Project number {p.number} and references like {p.number}-TSK-0001 never change.</small></label>
            <label><span>Portfolio</span><select name="portfolioId" defaultValue={p.portfolioId}>{portfolios.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label><span>Customer</span><input name="customer" list="setup-customers" defaultValue={customerName} placeholder="Type a name or pick one" /></label>
            <datalist id="setup-customers">{customers.map((c) => <option key={c.name} value={c.name} />)}</datalist>
            <label><span>Currency</span><MasterSelect name="currency" options={currencies} current={p.currency} blank="" style={{ width: 90 }} /></label>
            <DateInput name="start" label="Start " defaultValue={p.start?.toISOString()} />
            <DateInput name="end" label="End " defaultValue={p.end?.toISOString()} />
          </div>
          <SubmitButton>Save Details</SubmitButton>
        </form>

        <div className="setup-oneshot">
          <b>Set up everything in one go from Excel</b>
          <span className="small muted">The master template has a sheet for each part (Program, Streams, Modules, Milestones, Team, Resources and Tasks) with the same columns as these grids. Fill it, upload it, check the preview and approve.</span>
          <div className="form-row">
            <a className="btn" href={`/api/import/template?program=${encodeURIComponent(p.code)}`}>Download Master Template</a>
            <Link className="btn" href={`/programs/${p.code}/import?kind=TASK_TEMPLATE`}>Upload Master Template</Link>
          </div>
        </div>
      </>
    );
  } else if (cur === "financial") {
    const oneTimeDate = String(setting("finance.oneTimeDate") ?? "");
    const plan = money ? planBilling({
      model, contractValue: p.contractValue == null ? null : Number(p.contractValue), start: p.start, end: p.end,
      billedMilestoneIds: billing.filter((b) => b.status !== "PLANNED" && b.milestoneId).map((b) => b.milestoneId as string),
      milestones: milestones.map((m) => ({ id: m.id, code: m.code, ref: m.ref, name: m.name, due: m.due, value: m.value == null ? null : Number(m.value), weightPct: m.weightPct })),
      advancePct: Number(setting("finance.advancePct") ?? 0), retentionPct: Number(setting("finance.retentionPct") ?? 0),
      termsDays: Number(setting("finance.paymentTermsDays") ?? 30), oneTimeOn: String(setting("finance.oneTimeOn") ?? "END") as "START" | "END" | "DATE",
      oneTimeDate: oneTimeDate ? new Date(`${oneTimeDate}T00:00:00Z`) : null,
    }) : null;
    const cv = p.contractValue == null ? 0 : Number(p.contractValue);
    const planned = billing.filter((b) => b.status === "PLANNED").length;
    const billedTotal = billing.reduce((s, b) => s + Number(b.amount), 0);
    body = !money ? (
      <p className="notice">Contract value, budget and payments are visible to the CEO, CFO, Admin, Portfolio and Program Manager only.</p>
    ) : (
      <>
        {!moneyEdit && <p className="notice">You can see the financials but not change them. Admin, the Portfolio Manager or the Program Manager can.</p>}
        <form action={saveFinancial} className="pay-form" data-wizard-save>
          {hidden}
          <fieldset disabled={!moneyEdit} className="plain">
            <h3 className="setup-h">Contract</h3>
            <div className="form-grid">
              <label><span>Contract Value ({p.currency})</span><input name="contractValue" inputMode="decimal" defaultValue={p.contractValue == null ? "" : String(p.contractValue)} placeholder="e.g. 4500000 or 4.5M" /></label>
              <label><span>Budget Cost ({p.currency})</span><input name="budgetCost" inputMode="decimal" defaultValue={finance?.budgetCost == null ? "" : String(finance.budgetCost)} placeholder="Optional" /></label>
              <label><span>Target Margin %</span><input name="targetMarginPct" type="number" step="any" min={-100} max={100} defaultValue={finance?.targetMarginPct ?? 25} /></label>
            </div>
            <h3 className="setup-h">How the Customer Pays</h3>
            <div className="pay-models" role="radiogroup" aria-label="Payment Model">
              {PAYMENT_MODELS.map((m) => (
                <label key={m.value} className="pay-model">
                  <input type="radio" name="finance.paymentModel" value={m.value} defaultChecked={model === m.value} />
                  <span><b>{m.label}</b><br /><span className="small muted">{m.help}</span></span>
                </label>))}
            </div>
            <div className="form-grid">
              <label className="pay-terms"><span>Advance (Mobilisation) %</span><input name="finance.advancePct" type="number" step="any" min={0} max={100} defaultValue={Number(setting("finance.advancePct") ?? 0)} />
                <small className="muted">Paid at the start, taken pro rata off later payments.</small></label>
              <label className="pay-terms"><span>Retention %</span><input name="finance.retentionPct" type="number" step="any" min={0} max={100} defaultValue={Number(setting("finance.retentionPct") ?? 0)} />
                <small className="muted">Held from each payment, released at the end.</small></label>
              <label><span>Payment Terms (Days)</span><input name="finance.paymentTermsDays" type="number" min={0} max={365} defaultValue={Number(setting("finance.paymentTermsDays") ?? 30)} />
                <small className="muted">Due this many days after the milestone or date.</small></label>
              <label className="one-time"><span>One-Time Payment Falls On</span>
                <select name="finance.oneTimeOn" defaultValue={String(setting("finance.oneTimeOn") ?? "END")}>
                  <option value="START">Program Start</option><option value="END">Program End (Go-Live)</option><option value="DATE">A Date</option>
                </select></label>
              <span className="one-time"><DateInput name="finance.oneTimeDate" label="Payment Date " defaultValue={oneTimeDate || null} /></span>
            </div>
            <SubmitButton>Save Financials</SubmitButton>
          </fieldset>
        </form>

        <p className="small muted">Milestone-wise payments use the value or weight of each milestone, set on the <Link href={href("milestones")}>Milestones</Link> tab ({milestones.length} milestone{milestones.length === 1 ? "" : "s"}, {milestones.filter((m) => m.value != null).length} with a value).</p>

        <h3 className="setup-h">Payment Schedule</h3>
        {model === "CUSTOM" ? <p className="small muted">Custom schedule: add each payment below.</p> : plan && (
          <>
            {plan.warnings.length > 0 && <ul className="notice setup-warn">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            {plan.lines.length > 0 && (
              <>
                <p className="small muted">What {PAYMENT_MODELS.find((m) => m.value === model)?.label} with these terms gives. Nothing is saved until you create the billing plan.</p>
                <table>
                  <thead><tr><th>Payment</th><th>Due</th><th className="num">Amount ({p.currency})</th><th className="num">Of Contract</th></tr></thead>
                  <tbody>{plan.lines.map((l, k) => (
                    <tr key={k}><td>{l.label}</td><td>{formatDate(l.due)}</td><td className="num">{cur$(l.amount)}</td><td className="num">{cv ? `${((l.amount / cv) * 100).toFixed(1)}%` : "–"}</td></tr>))}
                    <tr className="total"><td><b>Total</b></td><td /><td className="num"><b>{cur$(plan.total)}</b></td><td className="num">{cv ? `${((plan.total / cv) * 100).toFixed(1)}%` : ""}</td></tr>
                  </tbody>
                </table>
                {moneyEdit && (
                  <form action={createBillingPlan} className="form-row">{hidden}
                    <SubmitButton pending="Creating…">{planned ? `Replace ${planned} Planned Line${planned === 1 ? "" : "s"} With This Schedule` : "Create Billing Plan"}</SubmitButton>
                    <span className="small muted">Invoiced and paid lines are kept; a milestone already invoiced is not billed again.</span>
                  </form>)}
              </>)}
          </>)}

        <h3 className="setup-h">Billing Plan <span className="small muted">({billing.length} line{billing.length === 1 ? "" : "s"}, {cur$(billedTotal)} {p.currency}{cv ? ` of ${cur$(cv)}` : ""})</span></h3>
        <table>
          <thead><tr><th>Payment</th><th>Due</th><th className="num">Amount ({p.currency})</th><th>Status</th><th /></tr></thead>
          <tbody>{billing.map((b) => (
            <tr key={b.id}><td>{b.label}</td><td>{formatDate(b.due)}</td><td className="num">{cur$(Number(b.amount))}</td>
              <td><span className={`loz ${b.status === "PAID" ? "done" : b.status === "INVOICED" ? "prog" : ""}`}>{b.status}</span></td>
              <td>{moneyEdit && b.status === "PLANNED" && <form action={removePaymentLine}>{hidden}<input type="hidden" name="id" value={b.id} /><button className="btn sm">Remove</button></form>}</td></tr>))}
            {!billing.length && <tr><td colSpan={5} className="small muted">No billing lines yet.</td></tr>}
          </tbody>
        </table>
        {moneyEdit && (
          <details className="setup-more" open={model === "CUSTOM"}>
            <summary className="small">Add a payment by hand</summary>
            <form action={addPaymentLine} className="form-row">{hidden}
              <input name="label" required placeholder="e.g. Go-Live Payment" aria-label="Payment" />
              <DateInput name="due" label="Due " required />
              <input name="amount" required inputMode="decimal" placeholder={`Amount (${p.currency})`} style={{ width: 140 }} aria-label="Amount" />
              <select name="milestoneId" aria-label="Milestone"><option value="">No milestone</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select>
              <SubmitButton>Add Payment</SubmitButton>
            </form>
          </details>)}
        <p className="small muted">Invoices and receipts are tracked on the <Link href={`/pnl/${p.code}`}>P&amp;L</Link> page.</p>
      </>
    );
  } else if (cur === "documents") {
    const docs = await db.document.findMany({ where: { programId: p.id, ...(money ? {} : { vault: "PROJECT" }) }, orderBy: { updatedAt: "desc" }, take: 12, select: { id: true, ref: true, title: true, kind: true, vault: true, currentVersion: true, updatedAt: true } });
    body = (
      <>
        {sp.uploaded && <p className="notice ok">Document uploaded to the Program Setup folder.</p>}
        <p className="small muted">The contract, SOW, solution documents and the baseline plan. They go into the program&apos;s document vault, folder Program Setup. Everything else is under <Link href={`/programs/${p.code}/documents`}>Documents</Link>.</p>
        <table>
          <thead><tr><th>Ref</th><th>Title</th><th>Kind</th><th>Vault</th><th className="num">Version</th><th>Updated</th></tr></thead>
          <tbody>{docs.map((d) => (
            <tr key={d.id}><td className="small">{d.ref ?? "–"}</td><td><Link href={`/programs/${p.code}/documents?doc=${d.id}`}>{d.title}</Link></td><td>{d.kind ?? "–"}</td><td>{d.vault === "FINANCIAL" ? "Financial" : "Project"}</td><td className="num">{d.currentVersion}</td><td>{formatDate(d.updatedAt)}</td></tr>))}
            {!docs.length && <tr><td colSpan={6} className="small muted">No documents yet.</td></tr>}
          </tbody>
        </table>
        <form action={uploadSetupDocument} className="form-row">{hidden}
          <input type="file" name="file" required aria-label="File" />
          <input name="title" placeholder="Title (default: file name)" aria-label="Title" />
          <select name="kind" defaultValue="CONTRACT" aria-label="Kind">
            <option value="CONTRACT">Contract or SOW</option><option value="SOLUTION">Solution or Design</option><option value="SIGNOFF">Sign-Off</option>
            <option value="TRAINING">Training</option><option value="MINUTES">Minutes</option><option value="OTHER">Other</option>
          </select>
          {money && <select name="vault" defaultValue="PROJECT" aria-label="Vault"><option value="PROJECT">Project Vault</option><option value="FINANCIAL">Financial Vault (money roles only)</option></select>}
          <SubmitButton pending="Uploading…">Upload</SubmitButton>
        </form>
      </>
    );
  } else if (cur === "streams" || cur === "modules" || cur === "milestones") {
    const kind = cur;
    const [rows, tasks] = await Promise.all([
      currentRows(p.id, kind),
      db.task.findMany({ where: { module: { stream: { programId: p.id } } }, select: { kind: true, plannedStart: true, plannedEnd: true, pctComplete: true, ownerId: true, ownerName: true, milestoneId: true, moduleId: true } }),
    ]);
    const allMods = await db.module.findMany({ where: { stream: { programId: p.id } }, select: { id: true, streamId: true, parentId: true, weightPct: true, code: true, name: true } });
    const asOf = p.reportDate ?? new Date();
    const R = setupRollup(streams.map((x) => ({ id: x.id, weightPct: x.weightPct })), allMods, milestones.map((m) => ({ id: m.id, code: m.code, streamId: m.streamId, moduleId: m.moduleId })), tasks, asOf, { green: p.ragGreen, amber: p.ragAmber });
    const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
    const RAGW: Record<string, string> = { G: "Green", A: "Amber", R: "Red", N: "Not Started" };
    const ragCell = (x: Stat) => ({ text: RAGW[x.rag], cls: `rag-${x.rag}` });
    const progress = (x: Stat | undefined) => (x ? [pc(x.actual), pc(x.expected), { text: `${x.variance >= 0 ? "+" : ""}${(x.variance * 100).toFixed(1)}%`, cls: x.variance < 0 ? "neg" : "" }, ragCell(x)] : []);
    const lists = {
      stream: streams.map((x) => x.name),
      parent: allMods.map((m) => m.code), module: allMods.map((m) => m.code),
      lead: members.filter((m) => !isCustomer(m.role)).map((m) => m.user.name),
    };
    const tpl = `/api/import/template?program=${encodeURIComponent(p.code)}`;
    const intro: Record<typeof kind, string> = {
      streams: "Workstreams are the top level of the program. Weight is each stream's share of program progress, as on your programme dashboard; blank weights split equally.",
      modules: "Modules (apps) sit in a stream; a module can sit under another module as a sub-module (Parent Module Code). Weight is the module's share of its stream, for example its number of scope items.",
      milestones: "Contract milestones for the whole program, a stream or one module (Module Code), with planned start and end. The same code (M1, M2 …) in several streams is combined below the way the dashboard does it.",
    };
    let grid: React.ReactNode;
    if (kind === "streams") {
      const subOf = (sid: string) => {
        const out: { id: string; code: string; name: string; depth: number }[] = [];
        const walk = (parent: string | null, depth: number) => allMods.filter((m) => m.streamId === sid && m.parentId === parent)
          .sort((x, y) => x.code.localeCompare(y.code)).forEach((m) => { out.push({ id: m.id, code: m.code, name: m.name, depth }); walk(m.id, depth + 1); });
        walk(null, 1);
        return out;
      };
      grid = <SetupGrid key="streams" program={p.code} kind="streams" rows={rows} templateHref={tpl} lists={lists} sub={Object.fromEntries(streams.map((x) => [x.id, subOf(x.id)]))}
        statHeads={["Modules", "Activity Lines", "% Complete", "Expected %", "Variance", "RAG", "Contribution", "Team"]}
        stats={Object.fromEntries(streams.map((x) => { const st = R.streams.get(x.id)!; return [x.id, [String(st.modules), st.lines.toLocaleString(), ...progress(st), pc(st.contribution), String(st.people)]]; }))}
        totals={[String(allMods.length), R.program.lines.toLocaleString(), ...progress(R.program), pc(R.program.actual), String(R.program.people)]} />;
    } else if (kind === "modules") {
      grid = <SetupGrid key="modules" program={p.code} kind="modules" rows={rows} templateHref={tpl} lists={lists}
        statHeads={["Activity Lines", "% Complete", "Expected %", "Variance", "RAG"]}
        stats={Object.fromEntries(allMods.map((m) => { const st = R.modules.get(m.id)!; return [m.id, [st.lines.toLocaleString(), ...progress(st)]]; }))} />;
    } else {
      grid = <SetupGrid key="milestones" program={p.code} kind="milestones" rows={rows} templateHref={tpl} lists={lists}
        statHeads={["Tasks", "% Complete", "Expected %", "Variance", "RAG"]}
        stats={Object.fromEntries(milestones.map((m) => { const st = R.milestones.get(m.id)!; return [m.id, [String(st.lines), ...progress(st)]]; }))} />;
    }
    if (kind !== "milestones") {
      grid = <StructureView program={p.code} streams={streams.map((x) => ({ id: x.id, name: x.name, weightPct: x.weightPct }))}
        modules={allMods.map((m) => ({ id: m.id, code: m.code, name: m.name, streamId: m.streamId, parentId: m.parentId }))}>{grid}</StructureView>;
    }
    const codes = [...new Set(milestones.map((m) => m.code))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const msStreams = streams.filter((x) => milestones.some((m) => m.streamId === x.id));
    body = (
      <>
        <p className="small muted">{intro[kind]} The figures on the right are worked out from the plan (as of {formatDate(asOf)}) so you can check them against your programme sheet.</p>
        {grid}
        {kind === "milestones" && codes.length > 0 && (
          <>
            <h3 className="setup-h">Milestone Progress, All Streams</h3>
            <div className="table-scroll">
              <table className="sg-summary">
                <thead><tr><th>Milestone</th><th>Planned Start</th><th>Planned End</th>{msStreams.map((x) => <th key={x.id} className="num">{x.name.split(/[ (,]/)[0]} %</th>)}<th className="num">Combined %</th><th className="num">Expected %</th><th className="num">Variance</th><th>RAG</th></tr></thead>
                <tbody>{codes.map((c) => {
                  const rowsC = milestones.filter((m) => m.code === c);
                  const starts = rowsC.map((m) => m.start).filter((d): d is Date => !!d), ends = rowsC.map((m) => m.due).filter((d): d is Date => !!d);
                  const cb = R.combined.get(c)!;
                  return (
                    <tr key={c}><td><b>{c}</b> {rowsC[0].name}</td>
                      <td>{starts.length ? formatDate(new Date(Math.min(...starts.map(Number)))) : "–"}</td><td>{ends.length ? formatDate(new Date(Math.max(...ends.map(Number)))) : "–"}</td>
                      {msStreams.map((x) => { const m = rowsC.find((y) => y.streamId === x.id && !y.moduleId); const st = m ? R.milestones.get(m.id) : null; return <td key={x.id} className="num">{st && st.lines ? `${Math.round(st.actual * 100)}%` : "—"}</td>; })}
                      <td className="num"><b>{cb.lines ? pc(cb.actual) : "—"}</b></td><td className="num">{cb.lines ? pc(cb.expected) : "—"}</td>
                      <td className={`num ${cb.variance < 0 ? "neg" : ""}`}>{cb.lines ? `${cb.variance >= 0 ? "+" : ""}${(cb.variance * 100).toFixed(1)}%` : "—"}</td>
                      <td className={`rag-${cb.rag}`}>{RAGW[cb.rag]}</td></tr>);
                })}</tbody>
              </table>
            </div>
          </>)}
      </>
    );
  } else if (cur === "team") {
    // Team (Manas, 19 Dec): names shown, type-ahead over the Resources master, email/phone fill in, new email = new resource.
    const memberIds = new Set(members.map((m) => m.userId));
    const [resources, loose, allocs] = await Promise.all([
      db.resource.findMany({ where: { status: { not: "EXITED" } }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, phone: true, designation: true, userId: true, user: { select: { email: true, active: true } }, allocations: { select: { programId: true, pct: true } } } }),
      db.user.findMany({ where: { active: true, resource: null }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, title: true } }),
      db.allocation.findMany({ where: { programId: p.id }, select: { pct: true, projectRole: true, resource: { select: { userId: true, phone: true } } } }),
    ]);
    const people: TeamPerson[] = [
      ...resources.filter((r) => !(r.userId && memberIds.has(r.userId)) && r.user?.active !== false).map((r) => ({
        key: `r:${r.id}`, name: r.name, email: r.user?.email ?? r.email ?? "", phone: r.phone ?? "", designation: r.designation ?? "",
        free: Math.max(0, 100 - r.allocations.filter((x) => x.programId !== p.id).reduce((s, x) => s + x.pct, 0)),
      })),
      ...loose.filter((u) => !memberIds.has(u.id)).map((u) => ({ key: `u:${u.id}`, name: u.name, email: u.email, phone: "", designation: u.title ?? "", free: 100 })),
    ];
    const allocOf = new Map(allocs.filter((x) => x.resource.userId).map((x) => [x.resource.userId!, x]));
    const hasRes = new Set(resources.filter((r) => r.userId).map((r) => r.userId!));
    const team: TeamMember[] = members.map((m) => {
      const side = sideOf(m.user.orgRole);
      const al = allocOf.get(m.userId);
      return {
        userId: m.userId, name: m.user.name, email: m.user.email, phone: al?.resource.phone ?? resources.find((r) => r.userId === m.userId)?.phone ?? "",
        role: m.role, roleLabel: ROLE_LABEL[m.role], pct: al ? String(al.pct) : "", projectRole: al?.projectRole ?? "", hasResource: hasRes.has(m.userId),
        canRole: m.userId !== user.id && canGrant(granter, m.role, side), canRemove: m.userId !== user.id && grantable.includes(m.role), you: m.userId === user.id,
      };
    });
    body = (
      <>
        <TeamGrid program={p.code} mode={mode} members={team} people={people} roles={grantable.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} projectRoles={await getOptions("projectRole")} />
      </>
    );
  } else if (cur === "roles") {
    const inUse = ALL_ROLES.filter((r) => members.some((m) => m.role === r));
    body = (
      <>
        {sp.saved && <p className="notice ok">{sp.saved === "0" ? "No changes." : `Saved ${sp.saved} module lead change${sp.saved === "1" ? "" : "s"}.`}</p>}
        <h3 className="setup-h">Key Roles</h3>
        <div className="key-roles">
          {KEY_ROLES.map((k) => {
            const who = members.filter((m) => m.role === k.role);
            return (
              <div key={k.role} className={`key-role ${who.length ? "" : "open"}`}>
                <div className="small muted">{ROLE_LABEL[k.role]}</div>
                <b>{who.length ? who.map((m) => m.user.name).join(", ") : "Not assigned"}</b>
                <div className="small muted">{k.why}</div>
              </div>);
          })}
        </div>

        <h3 className="setup-h">Members and Their Roles</h3>
        <p className="small muted">Change a role here. You can give: {grantable.map((r) => ROLE_LABEL[r]).join(", ")}. Customer accounts get customer roles only.</p>
        <table>
          <thead><tr><th>Name</th><th>Role in {p.code}</th><th /></tr></thead>
          <tbody>{members.map((m) => {
            const side = sideOf(m.user.orgRole);
            const can = m.userId !== user.id && canGrant(granter, m.role, side);
            const options = ALL_ROLES.filter((r) => r === m.role || canGrant(granter, r, side));
            return (
              <tr key={m.id}><td>{m.user.name}<div className="small muted">{m.user.email}</div></td>
                <td colSpan={2}>{can ? (
                  <form action={setMemberRole} className="form-row tight">{hidden}<input type="hidden" name="userId" value={m.userId} />
                    <select name="role" defaultValue={m.role} aria-label={`Role of ${m.user.name}`}>{options.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                    <SubmitButton className="btn sm">Change</SubmitButton>
                  </form>) : <>{ROLE_LABEL[m.role]}{m.userId === user.id && <span className="small muted"> (you)</span>}</>}</td></tr>);
          })}</tbody>
        </table>

        <h3 className="setup-h">Module Leads</h3>
        {modules.length ? (
          <form action={setModuleLeads} data-wizard-save>{hidden}
            <table>
              <thead><tr><th>Module</th><th>Stream</th><th>Module Lead</th></tr></thead>
              <tbody>{modules.map((m) => (
                <tr key={m.id}><td><b>{m.code}</b> {m.name}</td><td className="small">{m.stream}</td>
                  <td><select name={`lead:${m.id}`} defaultValue={m.leadId ?? ""} aria-label={`Lead of ${m.code}`}>
                    <option value="">No lead yet</option>
                    {members.filter((x) => !isCustomer(x.role)).map((x) => <option key={x.userId} value={x.userId}>{x.user.name} · {ROLE_LABEL[x.role]}</option>)}
                  </select></td></tr>))}
              </tbody>
            </table>
            <div className="form-row"><SubmitButton>Save Module Leads</SubmitButton></div>
          </form>) : <p className="small muted">No modules yet. Add them under <Link href={href("master")}>Master</Link>.</p>}

        <h3 className="setup-h">What Each Role Can Do</h3>
        <p className="small muted">Roles in this program. The full matrix is under Admin › Permissions.</p>
        <div className="table-scroll">
          <table className="role-matrix">
            <thead><tr><th>Area</th>{inUse.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>{AREAS.filter((a) => a !== "ADMIN").map((a) => (
              <tr key={a}><td>{AREA_LABEL[a]}</td>{inUse.map((r) => { const l = level(r, a); return <td key={r}><span className={`lv ${l === "-" ? "N" : l}`}>{LEVEL_WORD[l]}</span></td>; })}</tr>))}
            </tbody>
          </table>
        </div>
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

  const notices = (
    <>
      {sp.new && <p className="notice ok">Program {p.number} created. The wizard walks you through each part; skip any and come back, or switch to Tabs.</p>}
      {sp.e && <p className="notice err">{sp.e.slice(0, 200)}</p>}
      {sp.renamed && <p className="notice ok">Program details saved.</p>}
      {sp.fsaved && <p className="notice ok">{sp.fsaved === "0" ? "No changes." : "Financials saved."}</p>}
      {sp.planned && <p className="notice ok">Billing plan created with {sp.planned} planned payment{sp.planned === "1" ? "" : "s"}.</p>}
    </>
  );

  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Setup</div>
      <div className="page-head">
        <h1>{p.number} · {p.name}: Setup</h1>
        <span className="small muted">{done} of {steps.length} done</span>
        <span className="grow" />
        <div className="seg" role="group" aria-label="Setup view">
          <Link className={`btn sm ${mode === "tabs" ? "on" : ""}`} href={href(cur, "tabs")} aria-current={mode === "tabs" ? "true" : undefined}>Tabs</Link>
          <Link className={`btn sm ${mode === "wizard" ? "on" : ""}`} href={href(cur, "wizard")} aria-current={mode === "wizard" ? "true" : undefined}>Wizard</Link>
        </div>
      </div>
      {notices}
      {mode === "tabs" ? (
        <>
          <nav className="tabs setup-tabs" aria-label="Setup categories">
            {steps.map((s) => (
              <Link key={s.key} href={href(s.key)} className={s.key === cur ? "on" : ""} aria-current={s.key === cur ? "page" : undefined}>
                {s.title}{s.done ? <span className="tab-ok" aria-label="done"> ✓</span> : !s.optional ? <span className="tab-todo" aria-label="to do"> •</span> : null}
              </Link>))}
          </nav>
          <section className="widget setup-body setup-tabbody">
            <p className="small muted setup-hint">{steps[idx].hint}</p>
            {body}
          </section>
        </>
      ) : (
        <>
          <div className="setup-progress" aria-label={`Step ${idx + 1} of ${steps.length}`}><span style={{ width: `${((idx + 1) / steps.length) * 100}%` }} /></div>
          <div className={`setup${cur === "streams" || cur === "modules" || cur === "milestones" || cur === "team" ? " wide" : ""}`}>
            <ol className="setup-steps">
              {steps.map((s, i) => (
                <li key={s.key} className={`${s.key === cur ? "on" : ""} ${s.done ? "done" : ""}`}>
                  <Link href={href(s.key)}>
                    <span className="setup-n" aria-hidden>{s.done ? "✓" : i + 1}</span>
                    <span><b>{s.title}</b>{s.optional && <span className="small muted"> (optional)</span>}<br /><span className="small muted">{s.hint}</span></span>
                  </Link>
                </li>))}
            </ol>
            <section className="widget setup-body">
              <header>Step {idx + 1} of {steps.length} · {steps[idx].title}</header>
              {wizNav()}
              {body}
              {wizNav()}
            </section>
          </div>
        </>
      )}
    </>
  );
}
