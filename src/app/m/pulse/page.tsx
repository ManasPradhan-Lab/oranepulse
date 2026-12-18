import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { pct } from "@/lib/progress";
import { pulse } from "@/server/mobile/data";

export const metadata = { title: "Pulse" };
const RAG = { G: "On Track", A: "At Risk", R: "Off Track", N: "Not Started" } as const;

// Seniors' and customers' view: every program they can see, progress vs plan and late tasks. No money on the phone.
export default async function MobilePulse() {
  const user = await requireUser();
  const { programs, openDeps, customer } = await pulse(user);
  return (
    <>
      <h1>{customer ? "Progress" : "Pulse"}</h1>
      <p className="muted small">{programs.length} active programs · {openDeps} open customer dependencies</p>
      {programs.map((p) => (
        <Link key={p.id} href={customer ? "/" : `/programs/${p.code}`} className="mb-card">
          <div className="mb-row"><span className={`mb-ball ${p.rag}`} aria-label={RAG[p.rag]} /><span className="t" style={{ flex: 1 }}>{p.number} · {p.name}</span></div>
          <div className="mb-bar"><i style={{ width: pct(p.actual) }} /></div>
          <div className="s"><span>{pct(p.actual)} done, plan {pct(p.expected)}</span><span>{RAG[p.rag]}</span><span>{p.done}/{p.count} tasks</span>{p.late > 0 && <span style={{ color: "var(--r)" }}>{p.late} late</span>}</div>
        </Link>
      ))}
      {!programs.length && <p className="mb-empty">No active programs.</p>}
    </>
  );
}
