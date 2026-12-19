// Documents: the program's project vault and (money roles only) financial vault, as a document library (Manas 19 Dec:
// "like a SharePoint list"): folder tree, the list, and a right-hand panel with the preview, every detail, versions and upload.
import Link from "next/link";
import { db } from "@/lib/db";
import { programPage } from "@/server/delivery/context";
import { canWriteDoc } from "@/server/delivery/rights";
import { ACCEPT, internalFolderIds } from "@/server/delivery/docstore";
import { DOC_KINDS, DOC_KIND_LABEL, recordHref } from "@/server/delivery/links";
import { Flash, ProgramTabs } from "@/components/delivery/ui";
import type { ExplorerItem } from "@/components/delivery/DocExplorer";
import DocLibrary, { type LibraryContext } from "@/components/delivery/DocLibrary";
import { previewKind } from "@/server/delivery/docpreview";
import { getSetting } from "@/lib/settings";
import { tagKey } from "@/lib/tags";
import { docExtras, tagOptions, tagsOf } from "@/server/tags/data";
import "@/styles/tags.css";
import "@/styles/doclibrary.css";

type Folder = { id: string; parentId: string | null; name: string; vault: string; internal: boolean };
type SP = { folder?: string; doc?: string; vault?: string; q?: string; tag?: string; e?: string; ok?: string };

export default async function DocumentsPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const sp = await searchParams;
  const { program, may, user } = await programPage(code, "documents");
  const vaults = [may.docs.view && "PROJECT", may.docs.finView && "FINANCIAL"].filter(Boolean) as string[];

  let folders: Folder[] = await db.docFolder.findMany({ where: { programId: program.id, vault: { in: vaults } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const hideInternal = may.customer && may.settings.hideInternalFolders;
  const hidden = hideInternal ? internalFolderIds(folders) : new Set<string>();
  folders = folders.filter((f) => !hidden.has(f.id));
  const visibleFolder = (id: string | null) => !id || folders.some((f) => f.id === id);
  // Files per folder, and per vault in all (one vault's root files must not show on the other vault).
  const groups = await db.document.groupBy({ by: ["vault", "folderId"], where: { programId: program.id, vault: { in: vaults } }, _count: true });
  const counts = new Map(groups.filter((g) => g.folderId).map((g) => [g.folderId, g._count]));
  const vaultTotal = (v: string) => groups.filter((g) => g.vault === v && visibleFolder(g.folderId)).reduce((n, g) => n + g._count, 0);

  const doc = sp.doc ? await db.document.findUnique({ where: { id: sp.doc }, select: { id: true, programId: true, vault: true, folderId: true } }) : null;
  const docOk = doc && doc.programId === program.id && vaults.includes(doc.vault) && visibleFolder(doc.folderId);
  const folder = folders.find((f) => f.id === (docOk ? doc!.folderId : sp.folder)) ?? null;
  const vault = folder?.vault ?? (docOk ? doc!.vault : vaults.includes(sp.vault ?? "") ? sp.vault! : vaults[0]);
  // Search: title, reference or a tag ("#sap" looks for the tag only); ?tag= lists every document with that exact tag.
  const tagQ = sp.tag?.trim() ? tagKey(sp.tag) : null;
  const q = sp.q?.trim() || (tagQ ? `#${sp.tag!.trim()}` : undefined);
  const qTag = q?.startsWith("#") ? q.slice(1).trim() : null;
  const tagMatch = (t: string) => ({ tags: { some: { tag: tagQ ? { key: tagQ } : { label: { contains: t, mode: "insensitive" as const } } } } });
  const docs = await db.document.findMany({
    where: q
      ? { programId: program.id, vault: { in: vaults }, OR: qTag !== null ? [tagMatch(qTag)] : [{ title: { contains: q, mode: "insensitive" } }, { ref: { contains: q, mode: "insensitive" } }, tagMatch(q)] }
      : { programId: program.id, vault, folderId: folder?.id ?? null },
    include: { versions: { orderBy: { version: "desc" }, include: { uploadedBy: { select: { name: true } } } } },
    orderBy: { title: "asc" }, take: 500,
  });
  const shownDocs = docs.filter((d) => visibleFolder(d.folderId));
  const mayTag = !may.customer || (await getSetting(program.id, "tags.customersCanTag"));
  const [extras, docTags, allTags, streams, modules, milestones] = await Promise.all([
    docExtras(shownDocs.map((d) => d.id)),
    tagsOf("DOCUMENT", shownDocs.map((d) => d.id)),
    tagOptions(),
    db.stream.findMany({ where: { programId: program.id }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.module.findMany({ where: { stream: { programId: program.id } }, select: { id: true, code: true, name: true, streamId: true }, orderBy: { code: "asc" } }),
    db.milestone.findMany({ where: { programId: program.id }, select: { id: true, code: true, name: true }, orderBy: [{ due: "asc" }, { code: "asc" }] }),
  ]);
  const places = { streams, modules, milestones };
  const children = folders.filter((f) => f.vault === vault && f.parentId === (folder?.id ?? null));
  const canWrite = canWriteDoc(may, vault, true);
  const crumbs: Folder[] = [];
  for (let f = folder; f; f = folders.find((x) => x.id === f!.parentId) ?? null) crumbs.unshift(f);

  // tree: open the path to the current folder
  const open = new Set(crumbs.map((c) => c.id));
  const tree = (v: string, parentId: string | null, depth: number): React.ReactNode =>
    folders.filter((f) => f.vault === v && f.parentId === parentId).map((f) => (
      <div key={f.id}>
        <Link href={`?folder=${f.id}`} className={folder?.id === f.id && !docOk ? "on" : ""} style={{ paddingLeft: 6 + depth * 14 }}>
          <span className="ic">{open.has(f.id) ? "▾" : "▸"}</span><span>{f.name}{f.internal ? " (Internal)" : ""}</span>
          <span className="muted small" style={{ marginLeft: "auto" }}>{counts.get(f.id) ?? ""}</span>
        </Link>
        {open.has(f.id) && tree(v, f.id, depth + 1)}
      </div>
    ));

  const folderOptions = folders.filter((f) => f.vault === vault);
  const path = (f: Folder) => { const p: string[] = []; for (let x: Folder | undefined = f; x; x = folders.find((y) => y.id === x!.parentId)) p.unshift(x.name); return p.join(" › "); };
  const vaultLabel = (v: string) => (v === "PROJECT" ? "Project Vault" : "Financial Vault");

  const items: ExplorerItem[] = [
    ...(!q ? children.map((f): ExplorerItem => ({ kind: "folder", id: f.id, name: f.name, href: `?folder=${f.id}`, internal: f.internal, count: counts.get(f.id) ?? 0 })) : []),
    ...shownDocs.map((d): ExplorerItem => {
      const v = d.versions[0];
      const fdr = d.folderId ? folders.find((f) => f.id === d.folderId) : undefined;
      const linkHref = recordHref(program.code, d.linkedType, d.linkedId);
      return {
        kind: "doc", id: d.id, name: d.title, href: `?doc=${d.id}`, ref: d.ref ?? undefined, type: d.kind ? DOC_KIND_LABEL[d.kind] ?? d.kind : "",
        version: d.currentVersion, updated: (v?.uploadedAt ?? d.updatedAt).toISOString(), by: v?.uploadedBy?.name ?? "",
        size: v?.size, fileName: v?.fileName, versionId: v?.id, preview: v ? previewKind(v.fileName, v.mime) : "none", thumb: d.vault !== "FINANCIAL",
        location: q ? `${vaultLabel(d.vault)}${fdr ? " › " + path(fdr) : ""}` : undefined,
        tags: extras.get(d.id)?.tags, meta: extras.get(d.id)?.meta,
        info: {
          vault: d.vault, folderId: d.folderId, kind: d.kind, streamId: d.streamId, moduleId: d.moduleId, milestoneId: d.milestoneId,
          tagChips: docTags.get(d.id) ?? [],
          versions: d.versions.map((x) => ({ id: x.id, version: x.version, fileName: x.fileName, size: x.size, uploaded: x.uploadedAt.toISOString(), by: x.uploadedBy?.name ?? "", note: x.note })),
          link: linkHref ? { href: linkHref, label: d.linkedType === "GAP" ? "Gap record" : `${(d.linkedType ?? "").replace("_", " ").toLowerCase()} record` } : undefined,
          // In search results the panel edits only within the document's own vault folders, so moving is left to its folder view.
          canEdit: canWriteDoc(may, d.vault, d.createdById === user.id) && (!q || d.vault === vault),
          canDelete: canWriteDoc(may, d.vault, false),
        },
      };
    }),
  ];
  const ctx: LibraryContext = {
    programId: program.id, vault, vaultLabel: vaultLabel(vault),
    folder: folder ? { id: folder.id, name: folder.name, internal: folder.internal } : null,
    folderOptions: folderOptions.map((f) => ({ id: f.id, label: path(f) })),
    places, kinds: DOC_KINDS.map((k) => ({ value: k, label: DOC_KIND_LABEL[k] })), allTags, accept: ACCEPT, mayTag,
    canUpload: canWrite, canFolders: canWriteDoc(may, vault, false), customer: may.customer,
  };

  return (
    <>
      <ProgramTabs program={program} may={may} on="documents" />
      <div className="bar-head">
        <h1>Documents</h1>
        <form className="filters"><input name="q" data-screen-search defaultValue={q} placeholder="Search title, ref or #tag" aria-label="Search documents" /><button className="btn">Search</button></form>
      </div>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="split xp-split dl-split">
        <section className="widget tree dl-tree">
          {vaults.map((v) => (
            <div key={v}>
              <Link href={`?vault=${v}`} className={!folder && !docOk && vault === v && !q ? "on" : ""}><span className="ic">▾</span><b>{v === "PROJECT" ? "Project Vault" : "Financial Vault"}</b>
                <span className="muted small" style={{ marginLeft: "auto" }}>{vaultTotal(v) || ""}</span></Link>
              {tree(v, null, 1)}
            </div>
          ))}
          <p className="muted dl-tree-note">
            {may.docs.finView ? "Financial Vault: CEO, CFO, Admin, Portfolio and Program Managers only. " : ""}
            {may.customer ? "" : may.settings.hideInternalFolders ? "Internal folders are hidden from customers." : "Internal folders are visible to customers here (Settings)."}
          </p>
        </section>

        <section className="widget dl-wrap">
          <div className="crumbs dl-title">
            {q ? <>{qTag !== null ? <>Documents tagged <b>{q}</b></> : <>Search results for “{q}”</>} · <Link href="?">Clear</Link></> : <>
              <Link href={`?vault=${vault}`}>{vaultLabel(vault)}</Link>
              {crumbs.map((c) => <span key={c.id}> › <Link href={`?folder=${c.id}`}>{c.name}</Link></span>)}
            </>}
          </div>
          <DocLibrary items={items} search={!!q} selected={docOk ? doc!.id : null} ctx={ctx}
            emptyText={q ? "No document matches." : "This folder is empty."} />
        </section>
      </div>
    </>
  );
}
