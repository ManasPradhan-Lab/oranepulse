import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canEditLists, canEditOrgMasters, canViewMasters, MASTER_LISTS, masterList, SYSTEM_LISTS, type MasterGroup } from "@/lib/masters";
import { getOptions, listRows } from "@/server/masters/options";
import { MasterGrid } from "@/components/masters/MasterGrid";
import "@/styles/m6.css";
import "@/styles/masters.css";

export const metadata = { title: "Masters · Orane Pulse" };

// Masters other screens already own: linked here so there is one place to find every master, without a second copy to edit.
const ELSEWHERE: { group: MasterGroup; label: string; href: string; note: string; admin?: boolean }[] = [
  { group: "Organisation", label: "Engagement Types", href: "/admin?tab=numbering", note: "Admin" },
  { group: "Organisation", label: "Roles and Permissions", href: "/admin?tab=permissions", note: "Admin" },
  { group: "People", label: "Resources", href: "/resources", note: "Resources" },
  { group: "People", label: "Resource Contacts", href: "/admin?tab=contacts", note: "Admin", admin: true },
  { group: "People", label: "Users", href: "/admin?tab=users", note: "Admin" },
  { group: "Organisation", label: "Rate Cards", href: "/change-board/rates", note: "Change Board" },
];
const GROUPS: MasterGroup[] = ["Organisation", "People", "Delivery"];

export default async function MastersPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!canViewMasters(user.orgRole)) redirect("/");
  const { m = "portfolios" } = await searchParams;
  const [portfolios, customers, counts, tagCount] = await Promise.all([
    db.portfolio.findMany({ orderBy: [{ sort: "asc" }, { name: "asc" }], include: { _count: { select: { programs: true } } } }),
    db.customer.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { programs: true, users: true } } } }),
    Promise.all(MASTER_LISTS.map((l) => getOptions(l.key))),
    db.tag.count({ where: { active: true } }),
  ]);
  const countOf = Object.fromEntries(MASTER_LISTS.map((l, i) => [l.key, counts[i].length]));
  const sel = m === "portfolios" || m === "customers" || m === "system" || m === "tags" || masterList(m) ? m : "portfolios";

  const navLink = (key: string, label: string, n?: number) => (
    <Link key={key} href={`/masters?m=${key}`} className={sel === key ? "on" : ""}>{label}{n !== undefined && <span>{n}</span>}</Link>
  );
  const nav = (
    <nav className="ms-nav" aria-label="Masters">
      {GROUPS.map((g) => (
        <div key={g}>
          <h4>{g}</h4>
          {g === "Organisation" && <>{navLink("portfolios", "Portfolios", portfolios.filter((p) => p.active).length)}{navLink("customers", "Customers", customers.filter((c) => c.active).length)}</>}
          {MASTER_LISTS.filter((l) => l.group === g).map((l) => navLink(l.key, l.label, countOf[l.key]))}
          {g === "Delivery" && navLink("tags", "Tags", tagCount)}
          {ELSEWHERE.filter((e) => e.group === g && (!e.admin || user.orgRole === "ADMIN")).map((e) => (
            <Link key={e.label} href={e.href} className="ext" title={`Opens ${e.note}`}>{e.label}<span>{e.note} ↗</span></Link>
          ))}
        </div>
      ))}
      <h4>Fixed</h4>
      {navLink("system", "System Lists")}
    </nav>
  );

  let body: React.ReactNode;
  if (sel === "portfolios") {
    const industries = await getOptions("industry");
    body = (
      <section className="widget">
        <header>Portfolios</header>
        <p className="small muted">Every program belongs to one portfolio. Untick Active to stop offering a portfolio for new programs; its programs keep it. A portfolio with programs is never deleted.</p>
        <MasterGrid key="portfolios" mode="portfolio" saved canEdit={canEditOrgMasters(user.orgRole)} labelHeader="Portfolio" extraHeader="Industry" extraOptions={industries} inUseHeader="Programs"
          rows={portfolios.map((p) => ({ id: p.id, label: p.name, extra: p.industry ?? "", active: p.active, inUse: p._count.programs }))} />
      </section>
    );
  } else if (sel === "customers") {
    body = (
      <section className="widget">
        <header>Customers</header>
        <p className="small muted">Offered when you create or set up a program. Untick Active to stop offering a customer; its programs and customer users keep it.</p>
        <MasterGrid key="customers" mode="customer" saved canEdit={canEditOrgMasters(user.orgRole)} labelHeader="Customer" extraHeader="Short Name" inUseHeader="Programs"
          rows={customers.map((c) => ({ id: c.id, label: c.name, extra: c.short ?? "", active: c.active, inUse: c._count.programs, inUseText: `${c._count.programs} programs, ${c._count.users} customer users` }))} />
      </section>
    );
  } else if (sel === "tags") {
    const tags = await db.tag.findMany({ orderBy: [{ active: "desc" }, { sort: "asc" }, { label: "asc" }], include: { _count: { select: { tasks: true, documents: true } } } });
    body = (
      <section className="widget">
        <header>Tags</header>
        <p className="small muted">Tags on tasks and documents. Anyone can add a new tag where they work, take one off, or search by it (<Link href="/tags">Tags</Link>); this list is where Admin tidies them. Renaming a tag renames it on every task and document. Untick Active (or remove a tag that is in use) to retire it: it stays on its records but is no longer offered.</p>
        <MasterGrid key="tags" mode="tag" saved canEdit={canEditLists(user.orgRole)} labelHeader="Tag" inUseHeader="Tasks + Docs"
          rows={tags.map((t) => ({ id: t.id, label: t.label, active: t.active, inUse: t._count.tasks + t._count.documents, inUseText: `${t._count.tasks} tasks, ${t._count.documents} documents` }))} />
      </section>
    );
  } else if (sel === "system") {
    body = (
      <section className="widget">
        <header>System Lists</header>
        <p className="small muted">These lists drive workflows (statuses, SLAs, money), so they are fixed and change only with a Pulse release. Tell us if you need a value added.</p>
        <div className="ms-sys">{SYSTEM_LISTS.map((s) => (
          <div key={s.label} className="tile"><b>{s.label}</b><div className="small muted">Used in {s.where}</div><ul>{s.values.map((v) => <li key={v}>{v}</li>)}</ul></div>
        ))}</div>
      </section>
    );
  } else {
    const { list, saved, rows, stray } = await listRows(sel);
    body = (
      <section className="widget">
        <header>{list.label}</header>
        <p className="small muted">{list.help} Used in: {list.usedIn.map((u) => u.label).join(", ")}. Renaming a value renames it on those records too. {list.locked?.length ? `🔒 ${list.locked.join(", ")} ${list.locked.length === 1 ? "is" : "are"} used by Pulse itself and can only be reordered.` : ""}</p>
        <MasterGrid key={sel} mode="list" listKey={sel} saved={saved} canEdit={canEditLists(user.orgRole)} labelHeader="Value" inUseHeader="Records"
          locked={list.locked} upper={list.upper} rows={rows} stray={stray} />
      </section>
    );
  }

  const readOnly = !canEditLists(user.orgRole) && !canEditOrgMasters(user.orgRole);
  return (
    <>
      <div className="crumbs"><Link href="/admin">Admin</Link> / Masters</div>
      <h1>Masters {readOnly && <span className="loz">View Only</span>}</h1>
      <p className="small muted">Every dropdown list in Pulse, in one place. Pick a list on the left, edit it like a spreadsheet, then Save Changes.</p>
      <div className="ms-wrap">
        {nav}
        <div className="ms-main">{body}</div>
      </div>
    </>
  );
}
