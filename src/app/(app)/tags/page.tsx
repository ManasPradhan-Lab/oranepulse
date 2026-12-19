import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canViewMasters } from "@/lib/masters";
import { tagHref, tagKey } from "@/lib/tags";
import { Lozenge } from "@/components/Shell";
import { TagChips } from "@/components/tags/TagChips";
import { docExtras, tagCloud, tagScope, tagsOf } from "@/server/tags/data";
import "@/styles/tags.css";

export const metadata = { title: "Tags · Orane Pulse" };

// Tag search (Manas 19 Dec: anyone can search any tag). Every tag in use on tasks and documents the person can see,
// and everything carrying the picked tag. Follows the top-bar program switcher.
export default async function TagsPage({ searchParams }: { searchParams: Promise<{ t?: string; q?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const scope = await tagScope(user);
  const cloud = await tagCloud(user, scope);
  const q = (sp.q ?? "").replace(/^#+/, "").trim().toLowerCase();
  const shown = q ? cloud.filter((c) => c.label.toLowerCase().includes(q)) : cloud;
  const picked = sp.t ? await db.tag.findUnique({ where: { key: tagKey(sp.t) } }) : null;
  const codeOf = new Map(scope.programs.map((p) => [p.id, p]));

  const [tasks, docs] = picked
    ? await Promise.all([
        db.task.findMany({
          where: { AND: [scope.task, { tags: { some: { tagId: picked.id } } }] }, take: 300, orderBy: [{ plannedEnd: { sort: "asc", nulls: "last" } }, { ref: "asc" }],
          select: { id: true, ref: true, title: true, status: true, ownerName: true, owner: { select: { name: true } }, module: { select: { code: true, stream: { select: { programId: true } } } } },
        }),
        db.document.findMany({
          where: { AND: [scope.doc, { tags: { some: { tagId: picked.id } } }] }, take: 300, orderBy: { title: "asc" },
          select: { id: true, ref: true, title: true, programId: true, vault: true, updatedAt: true },
        }),
      ])
    : [[], []];
  const [taskTags, extras] = await Promise.all([tagsOf("TASK", tasks.map((t) => t.id)), docExtras(docs.map((d) => d.id))]);

  return (
    <>
      <div className="crumbs">Tags{picked && <> › #{picked.label}</>}</div>
      <div className="page-head">
        <h1>{picked ? `#${picked.label}` : "Tags"}</h1>
        {canViewMasters(user.orgRole) && <Link className="btn sm" href="/masters?m=tags">Manage Tags in Masters</Link>}
      </div>
      <p className="small muted">Tags are added on a task or a document by anyone who can see it. Pick a tag to see everything that carries it.</p>
      <section className="widget">
        <form className="filters" action="/tags">
          {sp.t && <input type="hidden" name="t" value={sp.t} />}
          <input data-screen-search name="q" defaultValue={sp.q} placeholder="Find a tag (press /)" aria-label="Find a tag" />
          <button className="btn sm">Find</button>
          <span className="grow" />
          <span className="small muted">{cloud.length} tag{cloud.length === 1 ? "" : "s"} in use</span>
        </form>
        <div className="tag-cloud">
          {shown.map((c) => (
            <Link key={c.id} href={tagHref(c.label)} className={`tag ${picked?.id === c.id ? "on" : ""} ${c.active ? "" : "off"}`} title={`${c.tasks} tasks, ${c.docs} documents`}>
              #{c.label}<span>{c.tasks + c.docs}</span>
            </Link>
          ))}
          {!shown.length && <span className="muted small">{cloud.length ? "No tag matches." : "No tags yet. Add one on a task or a document."}</span>}
        </div>
      </section>

      {sp.t && !picked && <p className="muted">There is no tag called “{sp.t}”.</p>}
      {picked && (
        <>
          <section className="widget">
            <header>Tasks ({tasks.length}{tasks.length === 300 ? "+" : ""}) {tasks.length > 0 && <Link className="small" href={`/tasks?view=all&when=all&tag=${encodeURIComponent(picked.label)}`}>Open in Tasks</Link>}</header>
            {tasks.length ? (
              <div className="scroll-x"><table>
                <thead><tr><th>Ref</th><th>Task</th><th>Program</th><th>Module</th><th>Owner</th><th>Status</th></tr></thead>
                <tbody>{tasks.map((t) => (
                  <tr key={t.id}>
                    <td className="nowrap"><Link href={`/tasks/${encodeURIComponent(t.id)}`}>{t.ref ?? "–"}</Link></td>
                    <td><Link href={`/tasks/${encodeURIComponent(t.id)}`}>{t.title}</Link><TagChips tags={taskTags.get(t.id)} /></td>
                    <td className="nowrap">{codeOf.get(t.module.stream.programId)?.number}</td>
                    <td>{t.module.code}</td>
                    <td>{t.owner?.name ?? t.ownerName ?? ""}</td>
                    <td><Lozenge s={t.status} /></td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <p className="muted small">No tasks you can see have this tag.</p>}
          </section>
          <section className="widget">
            <header>Documents ({docs.length}{docs.length === 300 ? "+" : ""})</header>
            {docs.length ? (
              <div className="scroll-x"><table>
                <thead><tr><th>Ref</th><th>Document</th><th>Program</th><th>Vault</th><th>Stream / Module / Milestone</th></tr></thead>
                <tbody>{docs.map((d) => {
                  const p = codeOf.get(d.programId);
                  const x = extras.get(d.id);
                  return (
                    <tr key={d.id}>
                      <td className="nowrap">{d.ref}</td>
                      <td><Link href={`/programs/${p?.code}/documents?doc=${d.id}`}>{d.title}</Link><TagChips tags={x?.tags} /></td>
                      <td className="nowrap">{p?.number}</td>
                      <td>{d.vault === "FINANCIAL" ? "Financial" : "Project"}</td>
                      <td className="small">{x?.meta.map((m) => m.value).join(" · ")}</td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            ) : <p className="muted small">No documents you can see have this tag.</p>}
          </section>
        </>
      )}
    </>
  );
}
