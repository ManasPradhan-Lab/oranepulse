import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, canEditItem, roleIn, isCustomer } from "@/lib/permissions";
import { formatDate, isoDate } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { customValue } from "@/server/grid/data";
import { DateInput } from "@/components/DateInput";
import { updateTask } from "@/server/tasks/actions";
import { addSubtask } from "@/server/tasks/attach";
import { MAX_DEPTH } from "@/lib/grid";
import { pct } from "@/lib/progress";
import { Lozenge } from "@/components/Shell";
import { RelationsPanel, type CustDep, type DepRow, type LinkRow, type Place } from "@/components/tasks/Relations";
import { isOnTask } from "@/lib/assignees";
import { tagOptions, tagsOf } from "@/server/tags/data";
import { TagEditor } from "@/components/tags/TagEditor";
import "@/styles/tags.css";

// Focused task page (Manas, 18 Dec): blockers first ("why it's waiting", what it holds up), a compact
// Planned/Actual table, everything else under More Details.
const d = (x: Date | null) => formatDate(x) || "–";
const todayIso = () => isoDate(new Date());

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; saved?: string }> }) {
  const { id } = await params;
  const { e, saved } = await searchParams;
  const user = await requireUser();
  const other = { select: { id: true, ref: true, title: true, status: true, ownerName: true, plannedEnd: true, owner: { select: { name: true } } } } as const;
  const t = await db.task.findUnique({
    where: { id },
    include: {
      module: { include: { stream: { include: { program: true } } } }, milestone: true, parent: true, owner: { select: { name: true } }, coOwner: { select: { name: true } },
      children: { orderBy: { sortOrder: "asc" } }, gaps: { include: { gap: true } }, assignees: { include: { user: { select: { name: true } } } },
      waitsOn: { include: { blocker: other }, orderBy: { createdAt: "asc" } },
      blocks: { include: { task: other }, orderBy: { createdAt: "asc" } },
      links: true,
    },
  });
  if (!t) notFound();
  const p = t.module.stream.program;
  if (!canOpenProgram(user, p.id)) notFound();
  const role = roleIn(user, p.id);
  const editable = t.kind !== "SECTION" && !!role && canEditItem(role, "PLAN", isOnTask(t, user.id));
  const today = todayIso();

  const [customerDeps, modules, milestones, autoDefault, fields, tagMap, allTags, custTag] = await Promise.all([
    db.dependency.findMany({ where: { status: { not: "CLOSED" }, OR: [{ taskId: t.id }, { tasks: { some: { taskId: t.id } } }] }, orderBy: { neededBy: "asc" } }),
    db.module.findMany({ where: { stream: { programId: p.id } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    db.milestone.findMany({ where: { programId: p.id }, select: { id: true, code: true, name: true }, orderBy: [{ due: "asc" }, { code: "asc" }] }),
    getSetting(p.id, "tasks.autoCompleteDefault"),
    db.customField.findMany({ where: { programId: p.id }, orderBy: { slot: "asc" } }),
    tagsOf("TASK", [t.id]),
    tagOptions(),
    getSetting(p.id, "tags.customersCanTag"),
  ]);
  // Tags (Manas 19 Dec): anyone who can see the task may tag it; customer users only when the program allows it.
  const canTag = t.kind !== "SECTION" && !!role && (!isCustomer(role) || custTag);
  const cv = (slot: number) => { const v = customValue(t.custom, slot); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(new Date(v + "T00:00:00Z")) : v; };
  type O = { id: string; ref: string | null; title: string; status: string; ownerName: string | null; plannedEnd: Date | null; owner: { name: string } | null };
  const dep = (x: { id: string; autoComplete: boolean }, o: O): DepRow => ({
    id: x.id, auto: x.autoComplete,
    other: { id: o.id, ref: o.ref, title: o.title, status: o.status, owner: o.owner?.name ?? o.ownerName, plannedEnd: o.plannedEnd ? formatDate(o.plannedEnd) : null, late: !!o.plannedEnd && isoDate(o.plannedEnd) < today },
  });
  const waitsOn = t.waitsOn.map((x) => dep(x, x.blocker)).sort((a, b) => Number(a.other.status === "COMPLETE") - Number(b.other.status === "COMPLETE"));
  const blocks = t.blocks.map((x) => dep(x, x.task));
  const customer: CustDep[] = customerDeps.map((c) => ({
    id: c.id, ref: c.ref, description: c.description, owner: c.customerOwner ?? c.owner, neededBy: c.neededBy ? formatDate(c.neededBy) : null,
    late: !!c.neededBy && isoDate(c.neededBy) < today, href: `/programs/${p.code}/dependencies/${encodeURIComponent(c.id)}`,
  }));
  const modLabel = new Map(modules.map((m) => [m.id, `${m.code} · ${m.name}`]));
  const msLabel = new Map(milestones.map((m) => [m.id, `${m.code} · ${m.name}`]));
  const links: LinkRow[] = t.links.filter((l) => l.placeType === "MODULE" || l.placeType === "MILESTONE").map((l) => ({
    type: l.placeType as "MODULE" | "MILESTONE", id: l.placeId, label: (l.placeType === "MODULE" ? modLabel : msLabel).get(l.placeId) ?? l.placeId,
  }));
  const linked = new Set(t.links.map((l) => `${l.placeType}:${l.placeId}`));
  const places: Place[] = [
    ...modules.filter((m) => m.id !== t.moduleId && !linked.has(`MODULE:${m.id}`)).map((m) => ({ type: "MODULE" as const, id: m.id, label: modLabel.get(m.id)! })),
    ...milestones.filter((m) => m.id !== t.milestoneId && !linked.has(`MILESTONE:${m.id}`)).map((m) => ({ type: "MILESTONE" as const, id: m.id, label: msLabel.get(m.id)! })),
  ];
  const late = t.status !== "COMPLETE" && !!t.plannedEnd && isoDate(t.plannedEnd) < today;

  return (
    <>
      <div className="crumbs">
        <Link href="/programs">Programs</Link> › <Link href={`/programs/${p.code}`}>{p.code}</Link> › <Link href={`/programs/${p.code}/grid?module=${encodeURIComponent(t.module.code)}`}>{t.module.code}</Link>
        {t.parent && <> › <Link href={`/tasks/${t.parent.id}`}>{t.parent.title}</Link></>} › {t.ref}
      </div>
      <h1>{t.title} <Lozenge s={t.status} /> {late && <span className="loz late">Late</span>}</h1>
      <p className="muted small">{t.ref ?? ""} · {t.assignees.length > 1 ? t.assignees.map((a) => a.user.name).join(", ") : t.owner?.name ?? t.ownerName ?? "No owner"} · {t.module.code}{t.milestone ? ` · ${t.milestone.code}` : ""} · {pct(t.pctComplete)} complete</p>
      {t.kind !== "SECTION" && <TagEditor entity="TASK" id={t.id} tags={tagMap.get(t.id) ?? []} options={allTags} canEdit={canTag} />}

      <div className="task-top">
        {t.kind !== "SECTION" ? (
          <RelationsPanel taskId={t.id} taskLabel={t.ref ?? "this task"} waitsOn={waitsOn} blocks={blocks} customer={customer} links={links}
            places={places} canEdit={editable} autoDefault={autoDefault} />
        ) : <section className="widget"><p className="muted">A section groups tasks. Open a task to see its dependencies.</p></section>}

        <section className="widget">
          <header>Dates and Progress</header>
          {e && <p className="err">{e.slice(0, 120)}</p>}
          {saved && !e && <p className="ok small">Saved.</p>}
          {editable ? (
            <form action={updateTask} className="stack">
              <input type="hidden" name="id" value={t.id} />
              <table className="task-dates">
                <thead><tr><th /><th>Start</th><th>End</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Planned</th><td><DateInput name="plannedStart" label="" defaultValue={t.plannedStart} /></td><td><DateInput name="plannedEnd" label="" defaultValue={t.plannedEnd} /></td></tr>
                  <tr><th scope="row">Actual</th><td><DateInput name="actualStart" label="" defaultValue={t.actualStart} /></td><td><DateInput name="actualEnd" label="" defaultValue={t.actualEnd} /></td></tr>
                </tbody>
              </table>
              <div className="form-row">
                <label>Status{" "}
                  <select name="status" defaultValue={t.status}>
                    <option value="NOT_STARTED">Not Started</option><option value="IN_PROGRESS">In Progress</option>
                    <option value="ON_HOLD">On Hold</option><option value="COMPLETE">Complete</option>
                  </select>
                </label>
                <label>% <input name="pct" type="number" min={0} max={100} step={5} defaultValue={Math.round(t.pctComplete * 100)} style={{ width: 70 }} /></label>
                <button className="btn primary">Save</button>
              </div>
              <p className="muted small">Dates: 1812 = 18 Dec this year, 181227 = 2027, T = today. Completing this task completes the tasks that wait on it with Auto on.</p>
            </form>
          ) : (
            <table className="task-dates">
              <thead><tr><th /><th>Start</th><th>End</th></tr></thead>
              <tbody>
                <tr><th scope="row">Planned</th><td>{d(t.plannedStart)}</td><td>{d(t.plannedEnd)}</td></tr>
                <tr><th scope="row">Actual</th><td>{d(t.actualStart)}</td><td>{d(t.actualEnd)}</td></tr>
              </tbody>
            </table>
          )}
        </section>
      </div>

      <details className="more widget">
        <summary>More Details</summary>
        <dl className="kv">
          <dt>Reference</dt><dd>{t.ref ?? "–"}</dd>
          <dt>Owner</dt><dd>{t.owner?.name ?? t.ownerName ?? "–"}</dd>
          <dt>Assigned To</dt><dd>{t.assignees.length ? t.assignees.map((a) => a.user.name).join(", ") : "–"}</dd>
          <dt>Co-owner</dt><dd>{t.coOwner?.name ?? "–"}</dd>
          <dt>Side</dt><dd>{t.side === "INTERNAL" ? "Internal" : t.side === "CUSTOMER" ? "Customer" : t.side}</dd>
          <dt>Stream</dt><dd>{t.module.stream.name}</dd>
          <dt>Module</dt><dd>{t.module.code} · {t.module.name}</dd>
          <dt>Milestone</dt><dd>{t.milestone ? `${t.milestone.code} · ${t.milestone.name}` : "–"}</dd>
          <dt>Effort</dt><dd>{t.effortDays != null ? `${t.effortDays} days` : "–"}</dd>
          <dt>Activity</dt><dd>{t.activityCode ?? "–"}</dd>
          {fields.map((f) => <Fragment key={f.slot}><dt>{f.label}</dt><dd>{cv(f.slot) ?? "–"}</dd></Fragment>)}
        </dl>
        {t.detail && <p>{t.detail}</p>}
        <h6>Requirements (Gaps)</h6>
        <ul>{t.gaps.map((g) => <li key={g.gapId}><b>{g.gap.gapCode}</b> {g.gap.title}</li>)}</ul>
        {!t.gaps.length && <p className="muted">No Gap linked.</p>}
        <h6>Subtasks</h6>
        <ul>{t.children.map((c) => <li key={c.id}><Link href={`/tasks/${c.id}`}>{c.ref ?? ""} {c.title}</Link> · {pct(c.pctComplete)}</li>)}</ul>
        {!t.children.length && <p className="muted">No subtasks.</p>}
        {editable && t.depth < MAX_DEPTH && (
          <form action={addSubtask} className="form-row">
            <input type="hidden" name="taskId" value={t.id} />
            <input name="title" placeholder="Add a subtask…" aria-label="New subtask name" maxLength={500} style={{ flex: 1, minWidth: 220 }} required />
            <button className="btn sm">+ Subtask</button>
          </form>)}
      </details>
    </>
  );
}
