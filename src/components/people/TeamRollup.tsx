// Team roll-up on a resource's Performance tab: the teams this person leads or manages, built from their engineers' tasks.
import Link from "next/link";
import { band } from "@/lib/people";
import { formatDate } from "@/lib/dates";
import type { teamRollup } from "@/server/people/rollup";

type Data = NonNullable<Awaited<ReturnType<typeof teamRollup>>>;
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
const Score = ({ s }: { s: number | null }) => (s == null ? <span className="muted">–</span> : <><b>{s}</b> <span className={`loz ${band(s).loz}`}>{band(s).label}</span></>);

export function TeamRollup({ data, showMembers }: { data: Data; showMembers: (programId: string | null) => boolean }) {
  return (
    <section className="widget">
      <header>
        Team Roll-up <span className="wright muted small">tasks due in the last 13 weeks from {formatDate(data.from)} · the averaging rule is a per-program setting (Performance)</span>
      </header>
      <table>
        <thead>
          <tr>
            <th>As</th><th>Team</th><th>People</th><th>FTE</th><th>Avg Allocation</th><th>Tasks Done / Due</th>
            <th>On Time</th><th>Throughput</th><th>Effort Accuracy</th><th>Productivity</th><th>Discipline</th><th>Averaged By</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.key}>
              <td>{r.role}</td>
              <td>{r.href ? <Link href={r.href}>{r.label}</Link> : r.label}</td>
              <td>{r.alloc.headcount}</td>
              <td>{r.alloc.fte}</td>
              <td>{r.alloc.avgPct == null ? "–" : `${r.alloc.avgPct}%`}</td>
              <td>{r.team.done} / {r.team.due}</td>
              <td>{pct(r.team.onTime)}</td>
              <td>{pct(r.team.throughput)}</td>
              <td>{pct(r.team.effortAccuracy)}</td>
              <td><Score s={r.team.productivity} /></td>
              <td><Score s={r.team.discipline} /></td>
              <td className="small">{r.team.method === "PEOPLE" ? "Each Person" : "Each Task"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.rows.map((r) =>
        r.breakdown ? (
          <details key={r.key} className="small">
            <summary>{r.label}: by program ({r.breakdown.length})</summary>
            <table>
              <thead><tr><th>Program</th><th>Tasks Done / Due</th><th>Productivity</th><th>Discipline</th></tr></thead>
              <tbody>
                {r.breakdown.map((b) => <tr key={b.href}><td><Link href={b.href}>{b.label}</Link></td><td>{b.done} / {b.due}</td><td><Score s={b.productivity} /></td><td><Score s={b.discipline} /></td></tr>)}
              </tbody>
            </table>
          </details>
        ) : showMembers(r.programId) && r.team.members.length ? (
          <details key={r.key} className="small">
            <summary>{r.role} · {r.label}: who the tasks sit with ({r.team.members.length})</summary>
            <table>
              <thead><tr><th>Person</th><th>Tasks Done / Due</th><th>Productivity</th><th>Discipline</th></tr></thead>
              <tbody>
                {r.team.members.map((m) => {
                  const rid = data.resourceOf[m.userId];
                  const name = data.names[m.userId] ?? "Unknown";
                  return (
                    <tr key={m.userId}>
                      <td>{rid ? <Link href={`/resources/${encodeURIComponent(rid)}?tab=performance`}>{name}</Link> : name}</td>
                      <td>{m.done} / {m.due}</td><td><Score s={m.productivity} /></td><td><Score s={m.discipline} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </details>
        ) : null,
      )}
      <p className="muted small">
        Each Task (default): all the team&apos;s tasks are pooled, so 10 tasks across 3 engineers count as the lead&apos;s 10 tasks. Each Person: every engineer is scored on their own tasks and the
        scores are averaged. Discipline is personal, so a team&apos;s is the average of its people. A task with several assignees counts for each of them. FTE = allocation % of the team ÷ 100.
      </p>
    </section>
  );
}
