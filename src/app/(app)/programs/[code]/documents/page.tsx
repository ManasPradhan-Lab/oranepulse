// Documents: the program's project vault and (money roles only) financial vault, as an explorer tree with versions.
import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { programPage } from "@/server/delivery/context";
import { canWriteDoc } from "@/server/delivery/rights";
import { ACCEPT, internalFolderIds } from "@/server/delivery/docstore";
import { DOC_KINDS, DOC_KIND_LABEL, fileSize, recordHref } from "@/server/delivery/links";
import { createFolder, deleteDocument, deleteFolder, updateDocument, updateFolder, uploadDocument } from "@/server/delivery/documents";
import { Flash, ProgramTabs } from "@/components/delivery/ui";
import { getSetting } from "@/lib/settings";
import { tagKey } from "@/lib/tags";
import { docExtras, tagOptions, tagsOf } from "@/server/tags/data";
import { TagEditor } from "@/components/tags/TagEditor";
import { TagChips } from "@/components/tags/TagChips";
import { DocPlaceFields } from "@/components/tags/DocPlaceFields";
import "@/styles/tags.css";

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
  const counts = new Map((await db.document.groupBy({ by: ["folderId"], where: { programId: program.id, vault: { in: vaults } }, _count: true })).map((g) => [g.folderId, g._count]));

  const doc = sp.doc ? await db.document.findUnique({
    where: { id: sp.doc },
    include: { versions: { orderBy: { version: "desc" }, include: { uploadedBy: { select: { name: true } } } }, folder: true },
  }) : null;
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
    include: { versions: { orderBy: { version: "desc" }, take: 1, include: { uploadedBy: { select: { name: true } } } } },
    orderBy: { title: "asc" }, take: 500,
  });
  const shownDocs = docs.filter((d) => visibleFolder(d.folderId));
  const mayTag = !may.customer || (await getSetting(program.id, "tags.customersCanTag"));
  const [extras, docTags, allTags, streams, modules, milestones] = await Promise.all([
    docExtras([...shownDocs.map((d) => d.id), ...(docOk ? [doc!.id] : [])]),
    docOk ? tagsOf("DOCUMENT", [doc!.id]) : Promise.resolve(new Map()),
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

  const cur = docOk ? doc!.versions[0] : null;
  const linkHref = docOk ? recordHref(program.code, doc!.linkedType, doc!.linkedId) : null;
  const folderOptions = folders.filter((f) => f.vault === vault);
  const path = (f: Folder) => { const p: string[] = []; for (let x: Folder | undefined = f; x; x = folders.find((y) => y.id === x!.parentId)) p.unshift(x.name); return p.join(" › "); };

  return (
    <>
      <ProgramTabs program={program} may={may} on="documents" />
      <div className="bar-head">
        <h1>Documents</h1>
        <form className="filters"><input name="q" data-screen-search defaultValue={q} placeholder="Search title, ref or #tag" aria-label="Search documents" /><button className="btn">Search</button></form>
      </div>
      <p className="muted small">
        {may.docs.finView ? "The Financial Vault is visible to CEO, CFO, Admin, Portfolio and Program Managers only." : "Every upload keeps its earlier versions."}
        {may.customer ? "" : may.settings.hideInternalFolders ? " Folders marked Internal are hidden from customer users." : " Internal folders are visible to customers in this program (Settings)."}
      </p>
      <Flash e={sp.e} ok={sp.ok} />
      <div className="split">
        <section className="widget tree">
          {vaults.map((v) => (
            <div key={v}>
              <Link href={`?vault=${v}`} className={!folder && !docOk && vault === v && !q ? "on" : ""}><span className="ic">▾</span><b>{v === "PROJECT" ? "Project Vault" : "Financial Vault"}</b>
                <span className="muted small" style={{ marginLeft: "auto" }}>{v === vault ? counts.get(null) ?? "" : ""}</span></Link>
              {tree(v, null, 1)}
            </div>
          ))}
        </section>

        <div>
          {docOk ? (
            <section className="widget">
              <div className="crumbs">{vault === "PROJECT" ? "Project Vault" : "Financial Vault"}{crumbs.map((c) => <span key={c.id}> › <Link href={`?folder=${c.id}`}>{c.name}</Link></span>)}</div>
              <h1 style={{ fontSize: 18 }}>{doc!.title} <span className="loz">{doc!.ref}</span>{cur && <span className="loz done">v{cur.version}</span>}</h1>
              <p className="muted small">
                {doc!.kind ? DOC_KIND_LABEL[doc!.kind] ?? doc!.kind : "Document"}
                {linkHref && <> · Linked to <Link href={linkHref}>{doc!.linkedType === "GAP" ? "Gap" : doc!.linkedType?.replace("_", " ").toLowerCase()} record</Link></>}
                {cur && <> · {cur.fileName} · {fileSize(cur.size)} · uploaded {formatDate(cur.uploadedAt)} by {cur.uploadedBy?.name ?? "–"}</>}
                {extras.get(doc!.id)?.meta.map((m) => <span key={m.label}> · {m.label}: {m.value}</span>)}
              </p>
              <TagEditor entity="DOCUMENT" id={doc!.id} tags={docTags.get(doc!.id) ?? []} options={allTags} canEdit={mayTag} />
              {cur && (
                <div className="form-row" style={{ margin: "8px 0" }}>
                  <a className="btn primary" href={`/api/documents/${cur.id}`}>Download</a>
                  {/^(application\/pdf|image\/)/.test(cur.mime) && <a className="btn" href={`/api/documents/${cur.id}?inline=1`} target="_blank" rel="noopener">Open in New Tab</a>}
                </div>
              )}
              {cur?.mime === "application/pdf" && <iframe className="preview" src={`/api/documents/${cur.id}?inline=1`} title={`Preview of ${doc!.title}`} />}
              {cur && cur.mime.startsWith("image/") && (
                // eslint-disable-next-line @next/next/no-img-element -- permission-checked file route, not a static asset
                <img className="preview-img" src={`/api/documents/${cur.id}?inline=1`} alt={doc!.title} />
              )}
              {cur && !/^(application\/pdf|image\/)/.test(cur.mime) && <p className="muted">No preview for this file type. Download it to open.</p>}

              <h3>Versions</h3>
              <table>
                <thead><tr><th>Version</th><th>File</th><th>Size</th><th>Uploaded</th><th>By</th><th>Note</th></tr></thead>
                <tbody>
                  {doc!.versions.map((x) => (
                    <tr key={x.id}>
                      <td>v{x.version}</td><td><a href={`/api/documents/${x.id}`}>{x.fileName}</a></td><td>{fileSize(x.size)}</td>
                      <td>{formatDate(x.uploadedAt)}</td><td>{x.uploadedBy?.name ?? "–"}</td><td>{x.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {canWriteDoc(may, doc!.vault, doc!.createdById === user.id) && (
                <div className="cols" style={{ marginTop: 12 }}>
                  <form action={uploadDocument} className="stack">
                    <b>Upload New Version</b>
                    <input type="hidden" name="programId" value={program.id} />
                    <input type="hidden" name="documentId" value={doc!.id} />
                    <input type="file" name="file" accept={ACCEPT} required />
                    <input name="note" placeholder="What changed (optional)" maxLength={300} />
                    <div><button className="btn primary">Upload Version {doc!.currentVersion + 1}</button></div>
                  </form>
                  <form action={updateDocument} className="stack">
                    <b>Details</b>
                    <input type="hidden" name="id" value={doc!.id} />
                    <label className="fld">Title<input name="title" defaultValue={doc!.title} required maxLength={200} /></label>
                    <label className="fld">Type
                      <select name="kind" defaultValue={doc!.kind ?? ""}><option value="">–</option>{DOC_KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}</select>
                    </label>
                    <label className="fld">Folder
                      <select name="folderId" defaultValue={doc!.folderId ?? ""}><option value="">(Vault root)</option>{folderOptions.map((f) => <option key={f.id} value={f.id}>{path(f)}</option>)}</select>
                    </label>
                    <DocPlaceFields {...places} labels streamId={doc!.streamId} moduleId={doc!.moduleId} milestoneId={doc!.milestoneId} />
                    <div><button className="btn">Save</button></div>
                  </form>
                </div>
              )}
              {canWriteDoc(may, doc!.vault, false) && (
                <form action={deleteDocument} style={{ marginTop: 12 }}>
                  <input type="hidden" name="id" value={doc!.id} />
                  <button className="btn danger sm">Delete Document and All Versions</button>
                </form>
              )}
            </section>
          ) : (
            <section className="widget">
              <div className="crumbs">
                {q ? <>{qTag !== null ? <>Documents tagged <b>{q}</b></> : <>Search results for “{q}”</>} · <Link href="?">Clear</Link></> : <>
                  <Link href={`?vault=${vault}`}>{vault === "PROJECT" ? "Project Vault" : "Financial Vault"}</Link>
                  {crumbs.map((c) => <span key={c.id}> › <Link href={`?folder=${c.id}`}>{c.name}</Link></span>)}
                </>}
              </div>
              <table>
                <thead><tr><th>Name</th><th>Reference</th><th>Type</th><th>Version</th><th>Updated</th><th>By</th></tr></thead>
                <tbody>
                  {!q && children.map((f) => (
                    <tr key={f.id}><td>📁 <Link href={`?folder=${f.id}`}>{f.name}</Link>{f.internal && <span className="loz risk" style={{ marginLeft: 6 }}>Internal</span>}</td>
                      <td /><td>Folder</td><td /><td /><td className="muted small">{counts.get(f.id) ?? 0} files</td></tr>
                  ))}
                  {shownDocs.map((d) => (
                    <tr key={d.id}>
                      <td>📄 <Link href={`?doc=${d.id}`}>{d.title}</Link><TagChips tags={extras.get(d.id)?.tags} /></td><td>{d.ref}</td><td>{d.kind ? DOC_KIND_LABEL[d.kind] ?? d.kind : ""}</td>
                      <td>v{d.currentVersion}</td><td>{formatDate(d.versions[0]?.uploadedAt ?? d.updatedAt)}</td><td>{d.versions[0]?.uploadedBy?.name ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!shownDocs.length && (q || !children.length) && <p className="muted">{q ? "No document matches." : "This folder is empty."}</p>}

              {canWrite && !q && (
                <div className="cols" style={{ marginTop: 12 }}>
                  <form action={uploadDocument} className="stack">
                    <b>Upload Document</b>
                    <input type="hidden" name="programId" value={program.id} />
                    <input type="hidden" name="vault" value={vault} />
                    <input type="hidden" name="folderId" value={folder?.id ?? ""} />
                    <input type="file" name="file" accept={ACCEPT} required />
                    <input name="title" placeholder="Title (default: the file name)" maxLength={200} />
                    <select name="kind" defaultValue="" aria-label="Type"><option value="">Type (optional)</option>{DOC_KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}</select>
                    <DocPlaceFields {...places} />
                    {mayTag && <>
                      <input name="tags" list="doc-tag-options" placeholder="Tags (optional, separate with commas)" maxLength={500} aria-label="Tags" />
                      <datalist id="doc-tag-options">{allTags.map((t) => <option key={t} value={t} />)}</datalist>
                    </>}
                    <div><button className="btn primary">Upload</button></div>
                  </form>
                  {canWriteDoc(may, vault, false) && (
                    <div className="stack">
                      <form action={createFolder} className="stack">
                        <b>New Folder</b>
                        <input type="hidden" name="programId" value={program.id} />
                        <input type="hidden" name="vault" value={vault} />
                        <input type="hidden" name="parentId" value={folder?.id ?? ""} />
                        <input name="name" placeholder="Folder name" required maxLength={120} />
                        {!may.customer && <label><input type="checkbox" name="internal" /> Internal (hidden from customers)</label>}
                        <div><button className="btn">Create Folder</button></div>
                      </form>
                      {folder && !may.customer && (
                        <form action={updateFolder} className="stack">
                          <b>This Folder</b>
                          <input type="hidden" name="id" value={folder.id} />
                          <input name="name" defaultValue={folder.name} required maxLength={120} aria-label="Folder name" />
                          <label><input type="checkbox" name="internal" defaultChecked={folder.internal} /> Internal (hidden from customers)</label>
                          <div className="form-row"><button className="btn">Save Folder</button></div>
                        </form>
                      )}
                      {folder && (
                        <form action={deleteFolder}><input type="hidden" name="id" value={folder.id} /><button className="btn danger sm">Delete Empty Folder</button></form>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
