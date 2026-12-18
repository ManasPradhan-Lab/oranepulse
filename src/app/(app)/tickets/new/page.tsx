import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { programsFor } from "@/server/ams/data";
import { CHANNEL_LABEL, CHANNELS, PRIORITIES, ticketAccess, TYPE_LABEL } from "@/server/ams/tickets";
import { raiseTicket } from "@/server/ams/actions";
import { Flash } from "@/components/ams/Bits";

export const metadata = { title: "Raise Ticket · Orane Pulse" };

export default async function NewTicketPage({ searchParams }: { searchParams: Promise<{ program?: string; type?: string; gap?: string; e?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = (await programsFor(user, "TICKETS")).filter((p) => ticketAccess(p.role, user.id).raise);
  if (!progs.length) return <><h1>Raise Ticket</h1><p className="muted">Your role cannot raise tickets in any program.</p></>;
  const wantUat = sp.type === "UAT_ISSUE";
  const p = progs.find((x) => x.id === sp.program) ?? progs.find((x) => (wantUat ? x.type === "PROJECT" : x.type === "AMS")) ?? progs[0];
  const a = ticketAccess(p.role, user.id);
  const types = (p.type === "AMS" ? ["INCIDENT", "SR"] : ["UAT_ISSUE"]) as (keyof typeof TYPE_LABEL)[];
  const modules = await db.module.findMany({ where: { stream: { programId: p.id } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } });
  const gaps = p.type === "PROJECT"
    ? await db.gap.findMany({ where: { frd: { module: { stream: { programId: p.id } } } }, select: { gapCode: true, title: true }, orderBy: { gapCode: "asc" }, take: 1000 })
    : [];

  return (
    <>
      <div className="crumbs"><Link href="/tickets">Tickets</Link> › Raise</div>
      <h1>Raise {p.type === "AMS" ? "Ticket" : "UAT Issue"}</h1>
      <Flash e={sp.e} />
      {progs.length > 1 && (
        <form method="get" className="toolbar">
          <label className="small">Program{" "}
            <select name="program" defaultValue={p.id}>{progs.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.name} ({x.type === "AMS" ? "AMS" : "Project"})</option>)}</select>
          </label>
          <button className="btn">Change Program</button>
          <span className="muted small">AMS programs take incidents and service requests; project programs take UAT issues.</span>
        </form>
      )}
      <section className="widget" style={{ maxWidth: 760 }}>
        <form action={raiseTicket}>
          <input type="hidden" name="programId" value={p.id} />
          <div className="grid3">
            <label className="field"><span>Type</span>
              <select name="type" defaultValue={types[0]}>{types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
            </label>
            <label className="field"><span>Priority</span>
              <select name="priority" defaultValue="P3">{PRIORITIES.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <label className="field"><span>Module</span>
              <select name="moduleId" defaultValue=""><option value="">Not Sure</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select>
            </label>
          </div>
          <label className="field"><span>Subject</span><input type="text" name="subject" required minLength={3} maxLength={200} /></label>
          {p.type === "PROJECT" && (
            <label className="field"><span>Gap ID</span>
              <input type="text" name="gapCode" list="gaps" defaultValue={sp.gap ?? ""} placeholder={gaps[0]?.gapCode ?? "e.g. FG-PS-001"} />
              <datalist id="gaps">{gaps.map((g) => <option key={g.gapCode} value={g.gapCode}>{g.title}</option>)}</datalist>
            </label>
          )}
          <label className="field"><span>What Happened</span><textarea name="description" rows={6} placeholder="Steps, error message, transaction code, who is affected" /></label>
          {!a.customer && (
            <div className="grid3">
              <label className="field"><span>Channel</span>
                <select name="channel" defaultValue="IN_APP">{CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select>
              </label>
              <label className="field"><span>Requester Name (if not you)</span><input type="text" name="requesterName" /></label>
              <label className="field"><span>Requester Email</span><input type="email" name="requesterEmail" /></label>
            </div>
          )}
          <label className="field"><span>CC List (emails, comma separated)</span><input type="text" name="cc" placeholder="name@customer.com, other@customer.com" /></label>
          <p className="muted small">You get an acknowledgement email with the ticket number and the response and resolution due times. The module lead is assigned automatically. Screenshot upload arrives with the shared file storage.</p>
          <button className="btn primary">Raise {p.type === "AMS" ? "Ticket" : "UAT Issue"}</button>
        </form>
      </section>
    </>
  );
}
