import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { markAllRead, markRead } from "@/server/notifications/actions";
import { PushToggle } from "@/components/m6/PushToggle";
import "@/styles/m6.css";

export const metadata = { title: "Notifications · Orane Pulse" };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const { all } = await searchParams;
  const user = await requireUser();
  const rows = await db.notification.findMany({ where: { userId: user.id, ...(all ? {} : { readAt: null }) }, orderBy: { createdAt: "desc" }, take: 200 });
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });
  return (
    <>
      <div className="crumbs">Notifications</div>
      <h1>Notifications</h1>
      <PushToggle />
      <div className="tabs" style={{ marginTop: 12 }}>
        <Link href="/notifications" className={all ? "" : "on"}>Unread ({unread})</Link>
        <Link href="/notifications?all=1" className={all ? "on" : ""}>All</Link>
      </div>
      <section className="widget">
        <div className="m6-toolbar"><span className="grow" />{unread > 0 && <form action={markAllRead}><button className="btn sm">Mark All Read</button></form>}</div>
        <table><tbody>
          {rows.map((n) => (
            <tr key={n.id} className={n.readAt ? "" : "unread"}>
              <td><b>{n.url ? <Link href={n.url}>{n.title}</Link> : n.title}</b>{n.body && <><br /><span className="small muted">{n.body}</span></>}</td>
              <td className="small muted">{n.kind}</td>
              <td className="small">{formatDate(n.createdAt)} {n.createdAt.toISOString().slice(11, 16)} UTC</td>
              <td>{!n.readAt && <form action={markRead}><input type="hidden" name="id" value={n.id} /><button className="btn sm">Mark Read</button></form>}</td>
            </tr>
          ))}
          {!rows.length && <tr><td className="muted">You are all caught up.</td></tr>}
        </tbody></table>
      </section>
    </>
  );
}
