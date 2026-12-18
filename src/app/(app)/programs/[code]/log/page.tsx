import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeProjectLog, projectLog, type LogKind } from "@/lib/projectLog";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Project Log · Orane Pulse" };
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5);
const KIND_LABEL: Record<LogKind, string> = { CREATE: "Created", UPDATE: "Changed", DELETE: "Deleted" };

export default async function ProjectLogPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ kind?: string; days?: string }> }) {
  const { code } = await params;
  const { kind, days = "30" } = await searchParams;
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!p) notFound();
  if (!(await canSeeProjectLog(user, p.id))) redirect(`/programs/${p.code}`);
  const k = kind === "CREATE" || kind === "UPDATE" || kind === "DELETE" ? kind : undefined;
  const d = Math.min(365, Math.max(1, Number(days) || 30));
  const rows = await projectLog([p.id], { kind: k, since: daysAgo(d), take: 1000 });
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${p.code}`}>{p.code}</Link> / Project Log</div>
      <div className="page-head"><h1>{p.number} · Project Log</h1></div>
      <p className="muted small">Every creation, change and deletion in this program. Visible to Program Manager and above (see Settings). Cleared when the program is closed.</p>
      <form className="filters" method="get">
        <label>Type <select name="kind" defaultValue={k ?? ""}><option value="">All</option><option value="CREATE">Created</option><option value="UPDATE">Changed</option><option value="DELETE">Deleted</option></select></label>{" "}
        <label>Last <select name="days" defaultValue={String(d)}>{[1, 7, 30, 90, 365].map((n) => <option key={n} value={n}>{n} day{n > 1 ? "s" : ""}</option>)}</select></label>{" "}
        <input data-screen-search placeholder="Filter (press /)" className="search-inline" aria-label="Filter log" />{" "}
        <button className="btn">Apply</button>
      </form>
      <section className="widget">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Type</th><th>Record</th><th>What</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{formatDate(r.at)} {r.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: process.env.APP_TZ || "Asia/Kolkata" })}</td>
                <td>{r.user?.name ?? "System"}</td>
                <td><span className={`loz ${r.kind === "DELETE" ? "late" : r.kind === "CREATE" ? "done" : "prog"}`}>{KIND_LABEL[r.kind as LogKind]}</span></td>
                <td className="nowrap">{r.ref ?? r.entity}</td>
                <td>{r.summary}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="muted">Nothing logged in this period.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
