import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { canEdit } from "@/lib/permissions";
import { ActionComposer, ActionInline, NotesEditor, OptionalToggle } from "@/components/m6/MeetingActions";
import { Lozenge } from "@/components/Shell";
import { MeetingForm } from "@/components/m6/MeetingForm";
import { MeetingRail } from "@/components/m6/MeetingRail";
import { railData } from "@/server/meetings/page-data";
import { actionModuleCode, programM6, tzLabel } from "@/server/settings/m6";
import { meetingRights } from "@/server/meetings/access";
import { inviteCandidates } from "@/server/meetings/queries";
import { endTime, nextOccurrence, recurText, timeOf } from "@/server/meetings/recurrence";
import { actionToTask, deleteAction, deleteMeeting, saveAttendance, saveNotes, sendInvite, toggleAction, updateMeeting } from "@/server/meetings/actions";
import { getOptions } from "@/server/masters/options";

export const metadata = { title: "Meeting · Orane Pulse" };

type SP = { day?: string; p?: string; q?: string; e?: string; saved?: string; sent?: string; edit?: string };

export default async function MeetingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const m = await db.meeting.findUnique({ where: { id }, include: { attendees: true, actions: { orderBy: { createdAt: "asc" } } } });
  if (!m) notFound();
  const rights = meetingRights(user, m);
  if (!rights.view) notFound();

  const program = m.programId ? await db.program.findUnique({ where: { id: m.programId }, include: { streams: { include: { modules: true } } } }) : null;
  const stream = program?.streams.find((s) => s.id === m.streamId);
  const modulesAll = program?.streams.flatMap((s) => s.modules) ?? [];
  const modules = modulesAll.filter((x, i) => modulesAll.findIndex((y) => y.code === x.code) === i);
  const people = await inviteCandidates(m.programId);
  const byId = new Map((await db.user.findMany({ where: { id: { in: [...m.attendees.map((a) => a.userId), ...m.actions.map((a) => a.ownerId ?? "")] } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u.name]));
  const mailOf = new Map((await db.user.findMany({ where: { id: { in: m.attendees.map((a) => a.userId) } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  const tasks = new Map((await db.task.findMany({ where: { id: { in: m.actions.map((a) => a.taskId ?? "") } }, select: { id: true, ref: true, status: true } })).map((t) => [t.id, t]));
  const canTask = !!m.programId && !!rights.role && canEdit(rights.role, "PLAN");
  const rail = await railData(user, { day: sp.day ?? m.start.toISOString().slice(0, 10), p: sp.p, q: sp.q });
  const next = nextOccurrence(m, new Date());
  const ed = rights.edit;
  const set = await programM6(m.programId);
  const pool = people.map((u) => ({ id: u.id, name: u.name }));

  return (
    <>
      <div className="crumbs"><Link href="/meetings">Meetings</Link> › {program ? <Link href={`/programs/${program.code}`}>{program.code}</Link> : "General"} › {m.ref ?? m.title}</div>
      <h1>{m.title} <span className="loz">{m.category}</span>{m.customer && <span className="loz prog">Customer</span>}</h1>
      <div className="m6-split">
        <MeetingRail meetings={rail.meetings} day={rail.day} selected={m.id} programs={rail.programs} p={sp.p} q={sp.q} />
        <div>
          {sp.e && <p className="err">{sp.e}</p>}
          {sp.saved && <p className="ok small">Saved.</p>}
          {sp.sent && <p className="ok small">Invite emailed to {sp.sent} people.</p>}
          <div className="m6-toolbar noprint">
            {m.ref && <span className="idchip">{m.ref}</span>}
            <span className="grow" />
            {ed && <Link className="btn" href={`/meetings/${m.id}?edit=${sp.edit ? "" : "1"}`}>{sp.edit ? "Close Edit" : "Edit Details"}</Link>}
            <a className="btn" href={`/api/meetings/${m.id}/ics`}>Download Invite (.ics)</a>
            {ed && <form action={sendInvite} className="inline"><input type="hidden" name="id" value={m.id} /><button className="btn">Email Invite</button></form>}
            <Link className="btn" href={`/meetings/${m.id}/print`} target="_blank">Minutes PDF</Link>
          </div>
          {ed && sp.edit ? (
            <section className="widget">
              <header>Edit Details</header>
              <MeetingForm action={updateMeeting} m={m} programId={m.programId} categories={await getOptions(m.programId ? "meetingProgram" : "meetingGeneral")} streams={program?.streams ?? []} modules={modules} submit="Save" />
              <form action={deleteMeeting} style={{ marginTop: 12 }}><input type="hidden" name="id" value={m.id} /><button className="btn danger">Delete Meeting</button></form>
            </section>
          ) : (
            <section className="widget">
              <header>Details</header>
              <dl className="kv">
                <dt>When</dt><dd>{formatDate(m.start)} · {timeOf(m.start)}–{endTime(m.start, m.durationMin)} ({m.durationMin} min) <span className="muted small">· {tzLabel(set.timeZone)}</span></dd>
                <dt>Repeat</dt><dd>{recurText(m)}{m.recurFreq !== "NONE" && next && <span className="muted"> · next {formatDate(next)}</span>}</dd>
                <dt>Program</dt><dd>{program ? `${program.number} · ${program.name}` : "General"}{stream && ` · ${stream.name}`}</dd>
                <dt>Modules</dt><dd>{m.moduleCodes.length ? m.moduleCodes.map((c) => <Link key={c} className="chip" href={program ? `/programs/${program.code}/${c}` : "#"}>{c}</Link>) : "–"}</dd>
                <dt>Location</dt><dd>{m.location ?? "–"}</dd>
                <dt>Tags</dt><dd>{m.tags.length ? m.tags.map((t) => <span key={t} className="chip">{t}</span>) : "–"}</dd>
              </dl>
            </section>
          )}

          <section className="widget" id="attendance">
            <header>With ({m.attendees.length}) · Present {m.attendees.filter((a) => a.present).length}</header>
            {ed ? (
              <form action={saveAttendance} className="stack">
                <input type="hidden" name="id" value={m.id} />
                <table><thead><tr><th>Person</th><th>Invite</th><th>Present</th><th>Remove</th></tr></thead><tbody>
                  {m.attendees.map((a) => (
                    <tr key={a.userId}><td>{byId.get(a.userId) ?? "Former User"}<div className="small muted">{mailOf.get(a.userId)}</div></td>
                      <td><OptionalToggle meetingId={m.id} userId={a.userId} optional={a.optional} /></td>
                      <td><input type="checkbox" name="present" value={a.userId} defaultChecked={a.present} aria-label="Present" /></td>
                      <td><input type="checkbox" name="remove" value={a.userId} aria-label="Remove" /></td></tr>
                  ))}
                </tbody></table>
                <div className="form-row">
                  <select name="add" multiple size={4} className="m6-input" aria-label="Invite more people">
                    {people.filter((u) => !m.attendees.some((a) => a.userId === u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                  <button className="btn primary">Save Attendance</button>
                </div>
              </form>
            ) : (
              <div>{m.attendees.map((a) => <span key={a.userId} className="chip">{a.present ? "✓ " : ""}{byId.get(a.userId)}{a.optional ? " (Optional)" : ""}</span>)}</div>
            )}
          </section>

          <section className="widget" id="notes">
            <header>Notes</header>
            {ed ? (
              <form action={saveNotes} className="stack">
                <input type="hidden" name="id" value={m.id} />
                <NotesEditor defaultValue={m.notes ?? ""} editable />
              </form>
            ) : <p style={{ whiteSpace: "pre-wrap" }}>{m.notes || <span className="muted">No notes yet.</span>}</p>}
          </section>

          <section className="widget" id="actions">
            <header>Actions ({m.actions.filter((a) => !a.done).length} Open of {m.actions.length})</header>
            <table>
              <thead><tr><th /><th>Action</th><th>Owner</th><th>Due</th><th>Task</th><th /></tr></thead>
              <tbody>
                {m.actions.map((a) => {
                  const t = a.taskId ? tasks.get(a.taskId) : null;
                  return (
                    <tr key={a.id}>
                      <td><form action={toggleAction}><input type="hidden" name="actionId" value={a.id} /><button className="btn sm" title={a.done ? "Reopen" : "Mark Done"} disabled={!ed && a.ownerId !== user.id && !t}>{a.done ? "✓" : "○"}</button></form></td>
                      <td style={a.done ? { textDecoration: "line-through", color: "var(--muted)" } : undefined}>{a.title}</td>
                      {ed ? <td colSpan={2}><ActionInline actionId={a.id} ownerId={a.ownerId} due={a.due ? a.due.toISOString().slice(0, 10) : null} pool={pool} late={!a.done && !!a.due && a.due < new Date()} /></td> : <>
                      <td>{a.ownerId ? byId.get(a.ownerId) : "–"}</td>
                      <td>{a.due ? formatDate(a.due) : "–"}</td></>}
                      <td>{t ? <><Link href={`/tasks/${t.id}`} className="idchip">{t.ref}</Link> <Lozenge s={t.status} /></> : canTask ? (
                        <form action={actionToTask} className="form-row">
                          <input type="hidden" name="actionId" value={a.id} />
                          <select name="moduleId" className="m6-input" defaultValue={modulesAll.find((x) => m.moduleCodes.includes(x.code))?.id} aria-label="Module">
                            {modulesAll.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
                          </select>
                          <button className="btn sm">Create Task</button>
                        </form>
                      ) : <span className="muted">–</span>}</td>
                      <td>{ed && !t && <form action={deleteAction}><input type="hidden" name="actionId" value={a.id} /><button className="btn sm danger" aria-label="Delete action">✕</button></form>}</td>
                    </tr>
                  );
                })}
                {!m.actions.length && <tr><td colSpan={6} className="muted">No actions yet.</td></tr>}
              </tbody>
            </table>
            {ed && <ActionComposer meetingId={m.id} attendees={pool.filter((u) => m.attendees.some((a) => a.userId === u.id))} pool={pool} autoTask={canTask && !!actionModuleCode(set, m.moduleCodes)} />}
            {canTask && !actionModuleCode(set, m.moduleCodes) && <p className="muted small">{set.actionTasks === "NEVER" ? "This program keeps actions as meeting actions (Admin > Settings)." : "Pick a module on the meeting so new actions become tasks automatically."} Create Task adds the action to the program&apos;s task list (one task table); ticking it here or on the task completes both.</p>}
          </section>
        </div>
      </div>
    </>
  );
}
