import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isCustomer } from "@/lib/permissions";
import { greeting } from "@/lib/insight/mypulse";
import { ATT } from "@/lib/people";
import { TaskCard } from "@/components/mobile/TaskCard";
import { meetingsToday, myAttendance, myWork } from "@/server/mobile/data";
import { markToday } from "@/server/mobile/actions";

export const metadata = { title: "Today · Pulse" };
const hm = (d: Date) => d.toISOString().slice(11, 16);

// Today (mobile home): attendance, meetings today, my work due now. Times show in UTC like the desktop meeting rail.
export default async function Today({ searchParams }: { searchParams: Promise<{ e?: string; added?: string }> }) {
  const user = await requireUser();
  if (isCustomer(user.orgRole)) redirect("/m/pulse");
  const sp = await searchParams;
  const now = new Date();
  const [work, meetings, att] = await Promise.all([myWork(user, now), meetingsToday(user, now), myAttendance(user, now)]);
  const of = (b: string) => work.filter((t) => t.bucket === b);
  const overdue = of("OVERDUE"), today = of("TODAY"), week = of("WEEK");
  const waiting = work.filter((t) => t.waiting).length;

  return (
    <>
      <h1>{greeting(now)}, {user.name.split(" ")[0]}</h1>
      <p className="muted small">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
      {sp.added && <p className="mb-note ok">Added {sp.added}.</p>}
      {sp.e && <p className="mb-note err">{sp.e.slice(0, 200)}</p>}

      {att && (
        <form action={markToday} className="mb-card" aria-label="Today's attendance">
          <input type="hidden" name="date" value={att.date} />
          <div className="t">{att.code ? `Marked: ${ATT[att.code as keyof typeof ATT]?.label ?? att.code}` : "Where are you working today?"}</div>
          <div className="mb-seg" style={{ marginTop: 8 }}>
            {att.codes.map((c) => <button key={c} name="code" value={c} className={att.code === c ? "on" : ""}>{ATT[c].label.replace("Work From ", "")}</button>)}
          </div>
          <div className="s">Leave goes through a request on the Attendance page.</div>
        </form>
      )}

      <div className="mb-stats">
        <Link href="/m/tasks?b=OVERDUE" className={`mb-stat ${overdue.length ? "bad" : ""}`}><b>{overdue.length}</b><span>Overdue</span></Link>
        <Link href="/m/tasks?b=TODAY" className="mb-stat"><b>{today.length}</b><span>Due Today</span></Link>
        <Link href="/m/tasks?b=WAITING" className="mb-stat"><b>{waiting}</b><span>Waiting</span></Link>
      </div>

      <h2>Meetings Today <Link href="/meetings" className="small">All</Link></h2>
      {meetings.length ? meetings.map((m) => (
        <Link key={m.id} href={`/meetings/${m.id}`} className="mb-card">
          <div className="t">{m.title}</div>
          <div className="s"><span>{hm(m.at)}–{hm(new Date(m.at.getTime() + m.durationMin * 60000))} UTC</span>{m.location && <span>{m.location}</span>}{m.customer && <span className="loz">Customer</span>}</div>
        </Link>
      )) : <p className="mb-empty">No meetings today.</p>}

      <h2>Overdue</h2>
      {overdue.length ? overdue.slice(0, 15).map((t) => <TaskCard key={t.id} t={t} />) : <p className="mb-empty">Nothing overdue.</p>}
      {overdue.length > 15 && <Link href="/m/tasks?b=OVERDUE" className="small">All {overdue.length} overdue</Link>}

      <h2>Due Today</h2>
      {today.length ? today.map((t) => <TaskCard key={t.id} t={t} />) : <p className="mb-empty">Nothing due today.</p>}

      {week.length > 0 && <><h2>Later This Week</h2>{week.slice(0, 10).map((t) => <TaskCard key={t.id} t={t} />)}</>}
    </>
  );
}
