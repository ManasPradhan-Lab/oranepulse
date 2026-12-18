import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { programScope } from "@/lib/permissions";
import { Lozenge } from "@/components/Shell";

export const metadata = { title: "MyPulse · Orane Pulse" };

export default async function MyPulse() {
  const user = await requireUser();
  const scope = programScope(user);
  const today = new Date();
  const progFilter = scope === "ALL" ? {} : { module: { stream: { programId: { in: scope } } } };
  const overdue = await db.task.findMany({
    where: { kind: "TASK", status: { not: "COMPLETE" }, plannedEnd: { lt: today }, ...progFilter, ...(user.orgRole === "ENGINEER" || user.orgRole === "CONTRACTOR" ? { ownerId: user.id } : {}) },
    include: { module: true }, orderBy: { plannedEnd: "asc" }, take: 25,
  });
  return (
    <>
      <div className="crumbs">MyPulse</div>
      <h1>Good Day, {user.name.split(" ")[0]}</h1>
      <section className="widget">
        <header>Overdue Tasks <span className="muted">({overdue.length})</span></header>
        <table>
          <thead><tr><th>Ref</th><th>Task</th><th>Module</th><th>Planned End</th><th>Status</th></tr></thead>
          <tbody>
            {overdue.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/tasks/${t.id}`}>{t.ref}</Link></td>
                <td><Link href={`/tasks/${t.id}`}>{t.title}</Link></td>
                <td>{t.module.code}</td>
                <td>{formatDate(t.plannedEnd)}</td>
                <td><Lozenge s="LATE" /></td>
              </tr>
            ))}
            {!overdue.length && <tr><td colSpan={5} className="muted">Nothing overdue.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
