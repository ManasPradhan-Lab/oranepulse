import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { isOnTask } from "@/lib/assignees";
import { canEditItem, roleIn } from "@/lib/permissions";
import { updateTask } from "@/server/tasks/actions";

export const metadata = { title: "Task · Pulse" };
const STATUS = [["NOT_STARTED", "Not Started"], ["IN_PROGRESS", "In Progress"], ["ON_HOLD", "On Hold"], ["COMPLETE", "Complete"]] as const;
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

// Quick update on the phone: status and % in one tap each; dates and everything else stay on the full task page.
export default async function MobileTask({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; e?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const t = await db.task.findUnique({
    where: { id: decodeURIComponent(id) },
    include: {
      module: { include: { stream: { include: { program: { select: { id: true, code: true } } } } } },
      assignees: { select: { userId: true, user: { select: { name: true } } } },
      waitsOn: { include: { blocker: { select: { id: true, ref: true, title: true, status: true } } } },
      blocks: { include: { task: { select: { id: true, ref: true, title: true } } } },
    },
  });
  if (!t || t.kind === "SECTION") notFound();
  const role = roleIn(user, t.module.stream.program.id);
  if (!role) notFound();
  const can = canEditItem(role, "PLAN", isOnTask(t, user.id));
  const ret = `/m/t/${encodeURIComponent(t.id)}`;
  const open = t.waitsOn.filter((w) => w.blocker.status !== "COMPLETE");
  const pctNow = Math.round(t.pctComplete * 100);
  const hidden = (
    <>
      <input type="hidden" name="id" value={t.id} /><input type="hidden" name="ret" value={ret} />
      <input type="hidden" name="plannedStart" value={iso(t.plannedStart)} /><input type="hidden" name="plannedEnd" value={iso(t.plannedEnd)} />
      <input type="hidden" name="actualStart" value={iso(t.actualStart)} /><input type="hidden" name="actualEnd" value={iso(t.actualEnd)} />
    </>
  );
  return (
    <>
      <p className="small muted" style={{ margin: 0 }}>{t.ref} · {t.module.stream.program.code} · {t.module.code}</p>
      <h1 style={{ fontSize: 19 }}>{t.title}</h1>
      {sp.saved && <p className="mb-note ok">Saved{t.assignees.length > 1 ? " for everyone on this task" : ""}.</p>}
      {sp.e && <p className="mb-note err">{sp.e.slice(0, 200)}</p>}
      {open.length > 0 && (
        <div className="mb-card late"><div className="t">Waiting on</div>
          {open.map((w) => <div key={w.blockerId} className="s"><Link href={`/m/t/${encodeURIComponent(w.blocker.id)}`}>{w.blocker.ref}</Link> {w.blocker.title}{w.autoComplete && <span className="loz">Auto</span>}</div>)}
        </div>)}
      <div className="mb-card">
        <div className="s" style={{ marginTop: 0 }}>
          <span>Planned end {t.plannedEnd ? formatDate(t.plannedEnd) : "–"}</span>
          <span>{t.assignees.length ? t.assignees.map((a) => a.user.name).join(", ") : t.ownerName ?? "Unassigned"}</span>
        </div>
        <div className="mb-bar"><i style={{ width: `${pctNow}%` }} /></div>
      </div>
      {can ? (
        <>
          <h2>Status</h2>
          <div className="mb-seg">
            {STATUS.map(([k, l]) => (
              <form key={k} action={updateTask}>{hidden}<input type="hidden" name="status" value={k} />
                <input type="hidden" name="pct" value={k === "COMPLETE" ? 100 : k === "NOT_STARTED" ? 0 : pctNow === 100 ? 90 : pctNow} />
                <button className={t.status === k ? "on" : ""}>{l}</button></form>))}
          </div>
          <h2>Progress</h2>
          <div className="mb-seg">
            {[0, 25, 50, 75, 100].map((p) => (
              <form key={p} action={updateTask}>{hidden}<input type="hidden" name="pct" value={p} />
                <input type="hidden" name="status" value={p === 100 ? "COMPLETE" : p === 0 && t.status === "NOT_STARTED" ? "NOT_STARTED" : t.status === "COMPLETE" || t.status === "NOT_STARTED" ? "IN_PROGRESS" : t.status} />
                <button className={pctNow === p ? "on" : ""}>{p}%</button></form>))}
          </div>
        </>
      ) : <p className="mb-empty">You can view this task. Only people on it or the module lead can update it.</p>}
      {t.blocks.length > 0 && <><h2>Holds Up</h2>{t.blocks.map((b) => <Link key={b.taskId} href={`/m/t/${encodeURIComponent(b.task.id)}`} className="mb-card"><div className="s" style={{ marginTop: 0 }}>{b.task.ref} {b.task.title}</div></Link>)}</>}
      <p style={{ marginTop: 20 }}><Link href={`/tasks/${encodeURIComponent(t.id)}`}>Open the full task page</Link> for dates, notes and links.</p>
    </>
  );
}
