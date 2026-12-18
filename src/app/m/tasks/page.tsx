import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { BUCKETS } from "@/lib/insight/mypulse";
import { TaskCard } from "@/components/mobile/TaskCard";
import { myWork } from "@/server/mobile/data";

export const metadata = { title: "My Tasks · Pulse" };

export default async function MobileTasks({ searchParams }: { searchParams: Promise<{ b?: string; q?: string }> }) {
  const user = await requireUser();
  const { b, q } = await searchParams;
  let work = await myWork(user);
  if (b === "WAITING") work = work.filter((t) => t.waiting);
  else if (b) work = work.filter((t) => t.bucket === b);
  const needle = q?.trim().toLowerCase();
  if (needle) work = work.filter((t) => `${t.ref} ${t.title} ${t.module}`.toLowerCase().includes(needle));
  const chips = [["", "All Open"], ...BUCKETS.map((x) => [x.id, x.label]), ["WAITING", "Waiting"]];
  return (
    <>
      <h1>My Tasks</h1>
      <form className="mb-row" style={{ margin: "10px 0" }}>
        {b && <input type="hidden" name="b" value={b} />}
        <input name="q" defaultValue={q} placeholder="Search my tasks" aria-label="Search my tasks" className="mb-search" style={{ flex: 1, font: "inherit", fontSize: 16, minHeight: 44, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 8 }} />
      </form>
      <div className="mb-seg" style={{ marginBottom: 12 }}>
        {chips.map(([k, l]) => <Link key={k} href={k ? `/m/tasks?b=${k}` : "/m/tasks"} className={`mb-btn ${(b ?? "") === k ? "primary" : ""}`} style={{ width: "auto", textDecoration: "none", display: "inline-flex", alignItems: "center" }}>{l}</Link>)}
      </div>
      {work.length ? work.map((t) => <TaskCard key={t.id} t={t} />) : <p className="mb-empty">No tasks here.</p>}
    </>
  );
}
