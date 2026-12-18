import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { search } from "@/server/insight/search";

export const metadata = { title: "Search · Orane Pulse" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const user = await requireUser();
  const r = await search(user, q);
  return (
    <>
      <div className="crumbs">Search</div>
      <h1>Search</h1>
      <form className="form-row" action="/search"><input name="q" defaultValue={q} placeholder="Tasks, references, people, milestones…" size={40} autoFocus /><button className="btn primary">Search</button></form>
      {q.trim().length >= 2 && !r.groups.length && <p className="muted">No results for “{q}”.</p>}
      {r.groups.map((g) => (
        <section className="widget" key={g.group}>
          <header>{g.group} <span className="muted">({g.hits.length})</span></header>
          <table><tbody>{g.hits.map((h) => <tr key={h.href + h.title}><td><Link href={h.href}>{h.title}</Link><div className="muted small">{h.sub}</div></td></tr>)}</tbody></table>
        </section>
      ))}
      {r.hiddenMoney && <p className="muted small">Financial results are hidden for your role.</p>}
    </>
  );
}
