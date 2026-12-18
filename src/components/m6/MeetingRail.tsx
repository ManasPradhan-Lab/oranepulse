// Left rail of Meetings (pulse-v1 meet.js): day calendar with prev/next, that day's meetings, then every meeting grouped by month.
import Link from "next/link";
import "@/styles/m6.css";
import type { VisibleMeeting } from "@/server/meetings/queries";
import { addDays, dayKey, lastOccurrence, nextOccurrence, occursOn, timeOf } from "@/server/meetings/recurrence";
import { formatDate } from "@/lib/dates";

type P = { meetings: VisibleMeeting[]; day: Date; selected?: string; programs: { id: string; code: string }[]; p?: string; q?: string };

export function MeetingRail({ meetings, day, selected, programs, p, q }: P) {
  const qs = (o: Record<string, string | undefined>) => {
    const s = new URLSearchParams(Object.entries({ day: dayKey(day), p, q, ...o }).filter(([, v]) => v) as [string, string][]).toString();
    return s ? `?${s}` : "";
  };
  const href = (id: string) => `/meetings/${id}${qs({})}`;
  const onDay = meetings.filter((m) => occursOn(m, day)).sort((a, b) => timeOf(a.start).localeCompare(timeOf(b.start)));
  const today = new Date();
  const groups = new Map<string, { m: VisibleMeeting; d: Date }[]>();
  for (const m of meetings) {
    const d = m.recurFreq === "NONE" ? m.start : lastOccurrence(m, today) ?? nextOccurrence(m, today) ?? m.start;
    const k = d.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).toUpperCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push({ m, d });
  }
  const sorted = [...groups.entries()].map(([k, v]) => [k, v.sort((a, b) => b.d.getTime() - a.d.getTime())] as const)
    .sort((a, b) => b[1][0].d.getTime() - a[1][0].d.getTime());
  return (
    <aside className="m6-rail">
      <form className="form-row" action="/meetings">
        <input type="hidden" name="day" value={dayKey(day)} />
        <select name="p" defaultValue={p ?? ""} className="m6-input" aria-label="Program">
          <option value="">All Programs</option>
          <option value="GEN">General (Town Hall etc.)</option>
          {programs.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
        </select>
        <input name="q" defaultValue={q} placeholder="Search Meetings" className="m6-input" style={{ flex: 1, minWidth: 0 }} />
      </form>
      <div className="m6-day" style={{ marginTop: 10 }}>
        <Link className="btn sm" href={`/meetings${qs({ day: dayKey(addDays(day, -1)) })}`} aria-label="Previous day">‹</Link>
        <span>{day.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })} {formatDate(day)}</span>
        <Link className="btn sm" href={`/meetings${qs({ day: dayKey(addDays(day, 1)) })}`} aria-label="Next day">›</Link>
      </div>
      <Link className="small" href={`/meetings${qs({ day: dayKey(today) })}`}>Today</Link>
      {onDay.map((m) => (
        <Link key={m.id} href={href(m.id)} className={`m6-item${m.id === selected ? " on" : ""}`}>
          <span className="t">{timeOf(m.start)}</span><b>{m.title}</b>
          <small>{m.durationMin} min{m.recurFreq !== "NONE" ? " · ⟳" : ""}{m.ref ? ` · ${m.ref}` : " · General"}</small>
        </Link>
      ))}
      {!onDay.length && <p className="muted small" style={{ padding: "8px 4px" }}>No meetings on this day.</p>}
      {sorted.map(([k, list]) => (
        <div key={k}>
          <h6>{k}</h6>
          {list.map(({ m, d }) => {
            const open = m.actions.filter((a) => !a.done).length;
            return (
              <Link key={m.id} href={href(m.id)} className={`m6-item${m.id === selected ? " on" : ""}`}>
                <b>{m.title}</b>
                <small>{formatDate(d)}{m.recurFreq !== "NONE" ? " · ⟳" : ""}{m.actions.length ? ` · ✓ ${m.actions.length - open}/${m.actions.length}` : ""}</small>
              </Link>
            );
          })}
        </div>
      ))}
      {!meetings.length && <p className="muted small">No meetings match.</p>}
    </aside>
  );
}
