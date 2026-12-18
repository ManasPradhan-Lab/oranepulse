// Printable minutes: the browser's Print > Save as PDF gives the meeting PDF (no PDF library needed on the server).
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { meetingRights } from "@/server/meetings/access";
import { endTime, recurText, timeOf } from "@/server/meetings/recurrence";
import { programM6, tzLabel } from "@/server/settings/m6";
import { PrintNow } from "@/components/m6/PrintNow";
import "@/styles/m6.css";

export const metadata = { title: "Minutes · Orane Pulse" };

export default async function MinutesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const m = await db.meeting.findUnique({ where: { id }, include: { attendees: true, actions: { orderBy: { createdAt: "asc" } } } });
  if (!m || !meetingRights(user, m).view) notFound();
  const program = m.programId ? await db.program.findUnique({ where: { id: m.programId } }) : null;
  const names = new Map((await db.user.findMany({ where: { id: { in: [...m.attendees.map((a) => a.userId), ...m.actions.map((a) => a.ownerId ?? "")] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return (
    <section className="widget" style={{ maxWidth: 800 }}>
      <PrintNow />
      <p className="muted small">Orane Pulse · Minutes of Meeting{m.ref ? ` · ${m.ref}` : ""}</p>
      <h1>{m.title}</h1>
      <dl className="kv">
        <dt>Program</dt><dd>{program ? `${program.number} · ${program.name}` : "General"}</dd>
        <dt>Date</dt><dd>{formatDate(m.start)} · {timeOf(m.start)}–{endTime(m.start, m.durationMin)} ({tzLabel((await programM6(m.programId)).timeZone)}) · {recurText(m)}</dd>
        <dt>Location</dt><dd>{m.location ?? "–"}</dd>
        <dt>Present</dt><dd>{m.attendees.filter((a) => a.present).map((a) => names.get(a.userId)).join(", ") || "–"}</dd>
        <dt>Absent</dt><dd>{m.attendees.filter((a) => !a.present).map((a) => names.get(a.userId)).join(", ") || "–"}</dd>
      </dl>
      <h3>Notes</h3>
      <p style={{ whiteSpace: "pre-wrap" }}>{m.notes || "–"}</p>
      <h3>Actions</h3>
      <table><thead><tr><th>#</th><th>Action</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead><tbody>
        {m.actions.map((a, i) => <tr key={a.id}><td>{i + 1}</td><td>{a.title}</td><td>{a.ownerId ? names.get(a.ownerId) : "–"}</td><td>{a.due ? formatDate(a.due) : "–"}</td><td>{a.done ? "Done" : "Open"}</td></tr>)}
      </tbody></table>
    </section>
  );
}
