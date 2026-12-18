import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { MeetingRail } from "@/components/m6/MeetingRail";
import { railData } from "@/server/meetings/page-data";
import { addDays, dayKey, endTime, nextOccurrence, occursOn, recurText, timeOf } from "@/server/meetings/recurrence";
import { canCreateMeeting } from "@/server/meetings/access";

export const metadata = { title: "Meetings · Orane Pulse" };

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ day?: string; p?: string; q?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const { day, programs, meetings } = await railData(user, sp);
  const onDay = meetings.filter((m) => occursOn(m, day)).sort((a, b) => timeOf(a.start).localeCompare(timeOf(b.start)));
  const upcoming = meetings
    .map((m) => ({ m, d: nextOccurrence(m, addDays(day, 1)) }))
    .filter((x) => x.d && x.d <= addDays(day, 14))
    .sort((a, b) => a.d!.getTime() - b.d!.getTime() || timeOf(a.m.start).localeCompare(timeOf(b.m.start)));
  const canNew = canCreateMeeting(user, null) || programs.some((p) => canCreateMeeting(user, p.id));
  const openActions = meetings.flatMap((m) => m.actions.filter((a) => !a.done && a.ownerId === user.id).map((a) => ({ a, m })));
  return (
    <>
      <div className="crumbs">Meetings</div>
      <h1>Meetings {canNew && <Link className="btn primary" style={{ fontSize: 14 }} href={`/meetings/new${sp.p ? `?p=${sp.p}` : ""}`}>New Meeting</Link>}</h1>
      <div className="m6-split">
        <MeetingRail meetings={meetings} day={day} programs={programs} p={sp.p} q={sp.q} />
        <div>
          <section className="widget">
            <header>{day.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })} {formatDate(day)}</header>
            <table>
              <thead><tr><th>Time</th><th>Meeting</th><th>Reference</th><th>Repeat</th><th>Location</th><th>Actions</th></tr></thead>
              <tbody>
                {onDay.map((m) => (
                  <tr key={m.id}>
                    <td>{timeOf(m.start)}–{endTime(m.start, m.durationMin)}</td>
                    <td><Link href={`/meetings/${m.id}?day=${dayKey(day)}`}><b>{m.title}</b></Link> <span className="loz">{m.category}</span></td>
                    <td>{m.ref ? <span className="idchip">{m.ref}</span> : <span className="muted">General</span>}</td>
                    <td className="small">{recurText(m)}</td><td className="small">{m.location}</td>
                    <td>{m.actions.filter((a) => !a.done).length} Open</td>
                  </tr>
                ))}
                {!onDay.length && <tr><td colSpan={6} className="muted">No meetings on this day.</td></tr>}
              </tbody>
            </table>
          </section>
          <div className="cols">
            <section className="widget">
              <header>Next 14 Days</header>
              <table><tbody>
                {upcoming.slice(0, 20).map(({ m, d }) => (
                  <tr key={m.id}><td>{formatDate(d)}</td><td>{timeOf(m.start)}</td><td><Link href={`/meetings/${m.id}?day=${dayKey(d!)}`}>{m.title}</Link></td></tr>
                ))}
                {!upcoming.length && <tr><td className="muted">Nothing scheduled.</td></tr>}
              </tbody></table>
            </section>
            <section className="widget">
              <header>My Open Actions</header>
              <table><tbody>
                {openActions.map(({ a, m }) => (
                  <tr key={a.id}><td><Link href={`/meetings/${m.id}#actions`}>{a.title}</Link><br /><span className="muted small">{m.ref ?? m.title}</span></td><td>{a.due ? formatDate(a.due) : "–"}</td></tr>
                ))}
                {!openActions.length && <tr><td className="muted">No open actions for you.</td></tr>}
              </tbody></table>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
