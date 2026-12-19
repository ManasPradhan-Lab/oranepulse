"use client";
// Documents library (Manas 19 Dec: "like a SharePoint list, the preview on the right-hand side, I can pop it out for full
// screen"). A command bar (New Folder, Upload, Open, Pop Out, Download, Print), the list (or tiles), and a right-hand
// panel: the selected file's Preview, Details (every field, editable) and Versions; Upload with every field; or the
// folder's settings. Double-click a file to pop it out full screen; a folder to open it. The selection is kept in the
// address (?doc=) so a link to a document opens the library with it selected.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Download, ExternalLink, FolderOpen, FolderPlus, Info, LayoutGrid, List, Maximize2, Printer, Upload, X,
} from "lucide-react";
import { tagHref } from "@/lib/tags";
import { TagEditor } from "@/components/tags/TagEditor";
import { DocPlaceFields } from "@/components/tags/DocPlaceFields";
import { createFolder, deleteDocument, deleteFolder, updateDocument, updateFolder, uploadDocument } from "@/server/delivery/documents";
import { DocPreview, FileIcon, ext, fileUrl, fmtDate, fmtSize, previewUrl, printDocument, type ExplorerItem } from "./DocExplorer";

type View = "icons" | "details";
type SortKey = "name" | "ref" | "type" | "version" | "updated" | "by" | "size";
type Panel = "item" | "upload" | "folder" | null;
type Tab = "preview" | "details" | "versions";

export type LibraryContext = {
  programId: string;
  vault: string;
  vaultLabel: string;
  folder: { id: string; name: string; internal: boolean } | null;
  /** Every folder of this vault, with its full path. */
  folderOptions: { id: string; label: string }[];
  places: Parameters<typeof DocPlaceFields>[0];
  kinds: { value: string; label: string }[];
  allTags: string[];
  accept: string;
  mayTag: boolean;
  canUpload: boolean;
  /** Create, rename and delete folders. */
  canFolders: boolean;
  customer: boolean;
};

function readPref<T extends string>(key: string, allowed: T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const v = window.localStorage.getItem(key) as T | null;
  return v && allowed.includes(v) ? v : fallback;
}

export default function DocLibrary({ items, emptyText, search, selected, ctx }: {
  items: ExplorerItem[]; emptyText: string; search?: boolean; selected?: string | null; ctx: LibraryContext;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>("details");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [selId, setSelId] = useState<string | null>(selected ?? null);
  // The right-hand panel opens for a selected item, Upload or New Folder, and is closed otherwise (no empty panel).
  const [panel, setPanel] = useState<Panel>(selected ? "item" : null);
  const [dropFiles, setDropFiles] = useState<FileList | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [tab, setTab] = useState<Tab>("preview");
  const [pop, setPop] = useState<ExplorerItem | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setView(readPref<View>("pulse-docs-view", ["icons", "details"], "details"));
    setTab(readPref<Tab>("pulse-docs-tab", ["preview", "details", "versions"], "preview"));
  }, []);
  // A new page (folder, saved form) may select another document.
  useEffect(() => { setSelId(selected ?? null); if (selected) setPanel("item"); }, [selected]);
  useEffect(() => { if (selected) document.getElementById(`xp-${selected}`)?.scrollIntoView({ block: "nearest" }); }, [selected]);

  const chooseView = (v: View) => { setView(v); localStorage.setItem("pulse-docs-view", v); };
  const chooseTab = (t: Tab) => { setTab(t); localStorage.setItem("pulse-docs-tab", t); };

  const sorted = useMemo(() => {
    const val = (it: ExplorerItem): string | number => {
      switch (sort.key) {
        case "name": return it.name.toLowerCase();
        case "ref": return it.ref ?? "";
        case "type": return (it.type ?? "").toLowerCase();
        case "version": return it.version ?? 0;
        case "updated": return it.updated ?? "";
        case "by": return (it.by ?? "").toLowerCase();
        case "size": return it.kind === "folder" ? it.count ?? 0 : it.size ?? 0;
      }
    };
    const cmp = (a: ExplorerItem, b: ExplorerItem) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.name.localeCompare(b.name);
    };
    return [...items.filter((i) => i.kind === "folder").sort(cmp), ...items.filter((i) => i.kind === "doc").sort(cmp)];
  }, [items, sort]);

  const sel = sorted.find((i) => i.id === selId) ?? null;

  /** Select an item and keep it in the address, without reloading the page. */
  const select = useCallback((it: ExplorerItem | null) => {
    setSelId(it?.id ?? null);
    setPanel(it ? "item" : null);
    const u = new URL(window.location.href);
    u.searchParams.delete("e"); u.searchParams.delete("ok");
    if (it?.kind === "doc") u.searchParams.set("doc", it.id); else u.searchParams.delete("doc");
    window.history.replaceState(window.history.state, "", u);
  }, []);

  const viewable = (it: ExplorerItem | null) => !!it && it.kind === "doc" && !!it.versionId && !!it.preview && it.preview !== "none";
  const open = useCallback((it: ExplorerItem) => {
    if (it.kind === "folder") return router.push(it.href);
    if (!it.versionId) return;
    if (it.preview && it.preview !== "none") setPop(it);
    else window.location.href = fileUrl(it.versionId); // opens in its own app (Word, PowerPoint, Outlook…)
  }, [router]);
  const newTab = (it: ExplorerItem) => {
    if (!viewable(it)) return;
    window.open(it.preview === "pdf" || it.preview === "image" ? fileUrl(it.versionId!, true) : previewUrl(it.versionId!), "_blank", "noopener");
  };
  const download = (it: ExplorerItem | null) => { if (it?.versionId) window.location.href = fileUrl(it.versionId); };
  const print = (it: ExplorerItem | null) => { if (viewable(it)) printDocument(it!.versionId!, it!.preview!); };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", esc); window.removeEventListener("scroll", close, true); };
  }, [menu]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!sorted.length) return;
    const i = sel ? sorted.indexOf(sel) : -1;
    const cols = view === "icons" && boxRef.current
      ? Math.max(1, Math.floor((boxRef.current.querySelector(".xp-icons")?.clientWidth ?? 600) / 118)) : 1;
    const move = (n: number) => { e.preventDefault(); const it = sorted[Math.max(0, Math.min(sorted.length - 1, (i < 0 ? 0 : i + n)))]; select(it); document.getElementById(`xp-${it.id}`)?.scrollIntoView({ block: "nearest" }); };
    if (e.key === "ArrowDown") move(cols);
    else if (e.key === "ArrowUp") move(-cols);
    else if (e.key === "ArrowRight" && view === "icons") move(1);
    else if (e.key === "ArrowLeft" && view === "icons") move(-1);
    else if (e.key === "Home") move(-sorted.length);
    else if (e.key === "End") move(sorted.length);
    else if (e.key === "Enter" && sel) { e.preventDefault(); open(sel); }
    else if (e.key === " " && sel) { e.preventDefault(); setPanel("item"); chooseTab("preview"); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p" && viewable(sel)) { e.preventDefault(); print(sel); }
  };

  const itemProps = (it: ExplorerItem) => ({
    id: `xp-${it.id}`,
    onClick: (e: React.MouseEvent) => { e.preventDefault(); select(it); },
    onDoubleClick: (e: React.MouseEvent) => { e.preventDefault(); open(it); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); select(it); setMenu({ x: e.clientX, y: e.clientY, id: it.id }); },
  });

  const th = (key: SortKey, label: string, cls?: string) => (
    <th className={cls} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="xp-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
        {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );

  const menuItem = menu ? sorted.find((i) => i.id === menu.id) : null;
  const showTags = items.some((i) => i.tags?.length);
  const openPanel = (p: Panel) => { setPanel(p); if (p !== "item") { setSelId(null); const u = new URL(window.location.href); u.searchParams.delete("doc"); window.history.replaceState(window.history.state, "", u); } };
  const pane = panel !== null && (panel !== "item" || !!sel);
  const canDrop = ctx.canUpload && !search;
  const isDoc = sel?.kind === "doc";

  return (
    <div className="xp dl" ref={boxRef}>
      <div className="xp-toolbar dl-cmd" role="toolbar" aria-label="Document library">
        {ctx.canFolders && !search && (
          <button type="button" className={`btn sm${pane && panel === "folder" ? " on" : ""}`} onClick={() => openPanel("folder")} title="New folder and folder settings">
            <FolderPlus size={14} aria-hidden /> New Folder
          </button>
        )}
        {ctx.canUpload && !search && (
          <button type="button" className={`btn sm${pane && panel === "upload" ? " on" : ""}`} onClick={() => openPanel("upload")} title="Upload a document">
            <Upload size={14} aria-hidden /> Upload
          </button>
        )}
        {sel && <span className="dl-sep" aria-hidden />}
        {sel && <button type="button" className="btn sm" onClick={() => open(sel)} title="Open (Enter or double-click)">Open</button>}
        {viewable(sel) && <button type="button" className="btn sm" onClick={() => setPop(sel)} title="Pop out the preview to full screen"><Maximize2 size={14} aria-hidden /> Pop Out</button>}
        {isDoc && sel!.versionId && <button type="button" className="btn sm" onClick={() => download(sel)}><Download size={14} aria-hidden /> Download</button>}
        {viewable(sel) && <button type="button" className="btn sm" onClick={() => print(sel)} title="Print (Ctrl/Cmd+P)"><Printer size={14} aria-hidden /> Print</button>}
        {isDoc && (
          <button type="button" className={`btn sm${pane && panel === "item" && tab === "details" ? " on" : ""}`} onClick={() => { setPanel("item"); chooseTab("details"); }} title="Edit the document's details">
            <Info size={14} aria-hidden /> Details
          </button>
        )}
        <span className="xp-gap" />
        <div className="xp-seg" role="group" aria-label="View">
          <button type="button" className={`btn sm${view === "details" ? " on" : ""}`} aria-pressed={view === "details"} onClick={() => chooseView("details")} title="List">
            <List size={14} aria-hidden /> List
          </button>
          <button type="button" className={`btn sm${view === "icons" ? " on" : ""}`} aria-pressed={view === "icons"} onClick={() => chooseView("icons")} title="Tiles">
            <LayoutGrid size={14} aria-hidden /> Tiles
          </button>
        </div>
      </div>

      <div className={`xp-body${pane ? " with-pane" : ""}`}>
        <div className={`xp-list${dragOver ? " dl-dragover" : ""}`} tabIndex={0} onKeyDown={onKey} aria-label="Files and folders" onClick={(e) => { if (e.target === e.currentTarget) select(null); }}
          onDragOver={canDrop ? (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } } : undefined}
          onDragLeave={canDrop ? (e) => { if (e.currentTarget === e.target) setDragOver(false); } : undefined}
          onDrop={canDrop ? (e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) { setDropFiles(e.dataTransfer.files); openPanel("upload"); } } : undefined}>
          {!sorted.length && (
            <div className="dl-emptylist">
              <FolderOpen size={44} strokeWidth={1.2} aria-hidden />
              <b>{emptyText}</b>
              {canDrop && <span className="muted small">Drag files here, or use Upload above.</span>}
            </div>
          )}
          {view === "icons" ? (
            <div className="xp-icons" role="listbox" aria-label="Files and folders">
              {sorted.map((it) => (
                <a key={it.id} href={it.href} role="option" aria-selected={selId === it.id} className={`xp-tile${selId === it.id ? " sel" : ""}`} title={it.location ? `${it.location} › ${it.name}` : it.name} {...itemProps(it)}>
                  <span className="xp-tile-ic">
                    {it.thumb && it.preview === "image" && it.versionId
                      // eslint-disable-next-line @next/next/no-img-element -- permission-checked file route
                      ? <img src={fileUrl(it.versionId, true)} alt="" loading="lazy" />
                      : <FileIcon item={it} size={48} />}
                  </span>
                  <span className="xp-tile-name">{it.name}</span>
                  <span className="xp-tile-sub">{it.kind === "folder" ? `${it.count ?? 0} files` : [ext(it.fileName).toUpperCase(), fmtSize(it.size)].filter(Boolean).join(" · ")}</span>
                  {!!it.tags?.length && <span className="xp-tile-tags" title={it.tags.map((t) => "#" + t).join(" ")}>{it.tags.map((t) => "#" + t).join(" ")}</span>}
                </a>
              ))}
            </div>
          ) : sorted.length > 0 && (
            <table className="xp-table">
              <thead>
                <tr>
                  {th("name", "Name", "xp-name")}
                  {search && <th className="c-loc">Location</th>}
                  {th("ref", "Reference", "c-ref")}{th("type", "Type")}{th("version", "Version", "c-ver")}{th("updated", "Modified", "c-mod")}{th("by", "Modified By", "c-by")}{th("size", "Size", "num c-size")}
                  {showTags && <th className="c-tags">Tags</th>}
                </tr>
              </thead>
              <tbody>
                {sorted.map((it) => (
                  <tr key={it.id} className={selId === it.id ? "sel" : ""} {...itemProps(it)}>
                    <td className="xp-name">
                      <a href={it.href} onClick={(e) => e.preventDefault()} tabIndex={-1}><FileIcon item={it} size={16} /> {it.name}</a>
                      {it.internal && <span className="loz risk" style={{ marginLeft: 6 }}>Internal</span>}
                    </td>
                    {search && <td className="muted small c-loc">{it.location}</td>}
                    <td className="c-ref">{it.ref}</td>
                    <td>{it.kind === "folder" ? "Folder" : it.type || ext(it.fileName).toUpperCase()}</td>
                    <td className="c-ver">{it.version ? `v${it.version}` : ""}</td>
                    <td className="c-mod">{fmtDate(it.updated)}</td>
                    <td className="c-by">{it.by}</td>
                    <td className="num c-size">{it.kind === "folder" ? `${it.count ?? 0} files` : fmtSize(it.size)}</td>
                    {showTags && <td className="xp-tags c-tags"><TagLinks tags={it.tags} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {pane && (
          <aside className="xp-pane dl-panel" aria-label="Details panel">
            <button type="button" className="dl-x" onClick={() => setPanel(null)} title="Close the panel" aria-label="Close the panel"><X size={16} /></button>
            {panel === "upload" && ctx.canUpload && !search ? <UploadPanel ctx={ctx} files={dropFiles} />
              : panel === "folder" && ctx.canFolders && !search ? <FolderPanel ctx={ctx} />
              : sel?.kind === "doc" ? (
                <DocPanel key={sel.id} it={sel} ctx={ctx} tab={tab} setTab={chooseTab}
                  onPop={() => setPop(sel)} onNewTab={() => newTab(sel)} viewable={viewable(sel)} />
              ) : sel?.kind === "folder" ? (
                <div className="dl-sec">
                  <div className="xp-pane-head"><FileIcon item={sel} size={28} /><div><b className="xp-pane-title">{sel.name}</b><div className="muted small">Folder · {sel.count ?? 0} files{sel.internal ? " · Internal" : ""}</div></div></div>
                  <div className="xp-pane-actions"><button type="button" className="btn sm primary" onClick={() => open(sel)}>Open Folder</button></div>
                </div>
              ) : null}
          </aside>
        )}
      </div>

      <div className="xp-status muted small" aria-live="polite">
        {sorted.length} {sorted.length === 1 ? "item" : "items"}
        {sel && <> · 1 selected{sel.kind === "doc" && sel.size != null ? ` · ${fmtSize(sel.size)}` : ""}</>}
        <span className="xp-hint">Double-click to open · right-click for more</span>
      </div>

      {menu && menuItem && (
        <ul className="xp-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 240) }} onClick={(e) => e.stopPropagation()}>
          <li><button type="button" role="menuitem" onClick={() => { setMenu(null); open(menuItem); }}><b>Open</b></button></li>
          {viewable(menuItem) && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); setPop(menuItem); }}>Pop Out (Full Screen)</button></li>}
          {viewable(menuItem) && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); newTab(menuItem); }}>Open in New Tab</button></li>}
          {menuItem.kind === "doc" && menuItem.versionId && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); download(menuItem); }}>Download</button></li>}
          {viewable(menuItem) && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); print(menuItem); }}>Print</button></li>}
          {menuItem.kind === "doc" && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); setPanel("item"); chooseTab("details"); }}>Details</button></li>}
          {menuItem.kind === "doc" && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); setPanel("item"); chooseTab("versions"); }}>Versions</button></li>}
        </ul>
      )}

      {pop && <PopOut it={pop} onClose={() => setPop(null)} onNewTab={() => newTab(pop)} onDownload={() => download(pop)} onPrint={() => print(pop)} />}
    </div>
  );
}

/** One labelled field, label above the box. */
function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="fld">{label}{children}</label>;
}

function KindSelect({ ctx, value }: { ctx: LibraryContext; value?: string | null }) {
  return <select name="kind" defaultValue={value ?? ""}><option value="">–</option>{ctx.kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>;
}

function FolderSelect({ ctx, value }: { ctx: LibraryContext; value?: string | null }) {
  return <select name="folderId" defaultValue={value ?? ""}><option value="">({ctx.vaultLabel} root)</option>{ctx.folderOptions.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>;
}

function UploadPanel({ ctx, files }: { ctx: LibraryContext; files: FileList | null }) {
  const [fileName, setFileName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  // A file dropped on the list arrives here: put it in the form's file box.
  useEffect(() => {
    if (!files?.length || !fileRef.current) return;
    const dt = new DataTransfer();
    dt.items.add(files[0]);
    fileRef.current.files = dt.files;
    setFileName(files[0].name);
  }, [files]);
  return (
    <div className="dl-sec">
      <h2 className="dl-h">Upload Document</h2>
      <p className="muted small">To {ctx.vaultLabel}{ctx.folder ? ` › ${ctx.folderOptions.find((f) => f.id === ctx.folder!.id)?.label ?? ctx.folder.name}` : ""}. Only the file is required.</p>
      <form action={uploadDocument} className="dl-form">
        <input type="hidden" name="programId" value={ctx.programId} />
        <input type="hidden" name="vault" value={ctx.vault} />
        <label className={`dl-drop${fileName ? " has" : ""}`}>
          <Upload size={20} aria-hidden />
          <span>{fileName || "Choose a file or drop it here"}</span>
          <input ref={fileRef} type="file" name="file" accept={ctx.accept} required onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")} />
        </label>
        <F label="Title"><input name="title" placeholder={fileName ? fileName.replace(/\.[^.]+$/, "") : "Default: the file name"} maxLength={200} /></F>
        <div className="dl-two">
          <F label="Type"><KindSelect ctx={ctx} /></F>
          <F label="Folder"><FolderSelect ctx={ctx} value={ctx.folder?.id} /></F>
        </div>
        <DocPlaceFields {...ctx.places} labels />
        {ctx.mayTag && <F label="Tags">
          <input name="tags" list="dl-tag-options" placeholder="Separate with commas" maxLength={500} />
          <datalist id="dl-tag-options">{ctx.allTags.map((t) => <option key={t} value={t} />)}</datalist>
        </F>}
        <div className="dl-actions"><button className="btn primary">Upload</button></div>
      </form>
    </div>
  );
}

function FolderPanel({ ctx }: { ctx: LibraryContext }) {
  const f = ctx.folder;
  return (
    <div className="dl-sec">
      <h2 className="dl-h">New Folder</h2>
      <p className="muted small">Inside {ctx.vaultLabel}{f ? ` › ${ctx.folderOptions.find((x) => x.id === f.id)?.label ?? f.name}` : ""}.</p>
      <form action={createFolder} className="dl-form">
        <input type="hidden" name="programId" value={ctx.programId} />
        <input type="hidden" name="vault" value={ctx.vault} />
        <input type="hidden" name="parentId" value={f?.id ?? ""} />
        <F label="Name"><input name="name" required maxLength={120} /></F>
        {!ctx.customer && <label className="dl-check"><input type="checkbox" name="internal" /> Internal (hidden from customers)</label>}
        <div className="dl-actions"><button className="btn primary">Create Folder</button></div>
      </form>
      {f && !ctx.customer && <>
        <h2 className="dl-h">This Folder</h2>
        <form action={updateFolder} className="dl-form">
          <input type="hidden" name="id" value={f.id} />
          <F label="Name"><input name="name" defaultValue={f.name} required maxLength={120} /></F>
          <label className="dl-check"><input type="checkbox" name="internal" defaultChecked={f.internal} /> Internal (hidden from customers)</label>
          <div className="dl-actions"><button className="btn">Save Folder</button></div>
        </form>
      </>}
      {f && (
        <form action={deleteFolder} className="dl-danger"><input type="hidden" name="id" value={f.id} /><button className="btn danger sm">Delete Empty Folder</button></form>
      )}
    </div>
  );
}

function DocPanel({ it, ctx, tab, setTab, onPop, onNewTab, viewable }: {
  it: ExplorerItem; ctx: LibraryContext; tab: Tab; setTab: (t: Tab) => void;
  onPop: () => void; onNewTab: () => void; viewable: boolean;
}) {
  const d = it.info;
  const [confirmDel, setConfirmDel] = useState(false);
  const tabs: [Tab, string][] = [["preview", "Preview"], ["details", "Details"], ["versions", `Versions (${d?.versions.length ?? 0})`]];
  return (
    <div className="dl-doc">
      <div className="xp-pane-head">
        <FileIcon item={it} size={28} />
        <div style={{ minWidth: 0 }}>
          <b className="xp-pane-title">{it.name}</b>
          <div className="muted small">{[it.ref, it.version && `v${it.version}`, fmtSize(it.size), fmtDate(it.updated), it.by].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      {viewable && (
        <div className="dl-head-tools">
          <button type="button" className="dl-x" onClick={onNewTab} title="Open in a new tab" aria-label="Open in a new tab"><ExternalLink size={15} /></button>
          <button type="button" className="dl-x" onClick={onPop} title="Pop out to full screen" aria-label="Pop out to full screen"><Maximize2 size={15} /></button>
        </div>
      )}
      <div className="dl-tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === "preview" && (
        <div className="dl-preview">
          {it.versionId && it.preview ? <DocPreview versionId={it.versionId} preview={it.preview} name={it.name} /> : <p className="muted xp-nopreview">No file.</p>}
        </div>
      )}

      {tab === "details" && d && (
        <div className="dl-sec">
          <dl className="dl-kv">
            <dt>Reference</dt><dd>{it.ref ?? "–"}</dd>
            <dt>File</dt><dd className="dl-break">{it.fileName ?? "–"}</dd>
            <dt>Vault</dt><dd>{d.vault === "PROJECT" ? "Project Vault" : "Financial Vault"}</dd>
            {d.link && <><dt>Linked To</dt><dd><Link href={d.link.href}>{d.link.label}</Link></dd></>}
          </dl>
          {d.canEdit ? (
            <form action={updateDocument} className="dl-form">
              <input type="hidden" name="id" value={it.id} />
              <F label="Title"><input name="title" defaultValue={it.name} required maxLength={200} /></F>
              <div className="dl-two">
                <F label="Type"><KindSelect ctx={ctx} value={d.kind} /></F>
                <F label="Folder"><FolderSelect ctx={ctx} value={d.folderId} /></F>
              </div>
              <DocPlaceFields {...ctx.places} labels streamId={d.streamId} moduleId={d.moduleId} milestoneId={d.milestoneId} />
              <div className="dl-actions"><button className="btn primary">Save Details</button></div>
            </form>
          ) : (
            <dl className="dl-kv">
              <dt>Title</dt><dd>{it.name}</dd>
              <dt>Type</dt><dd>{it.type || "–"}</dd>
              <dt>Folder</dt><dd>{ctx.folderOptions.find((f) => f.id === d.folderId)?.label ?? `(${ctx.vaultLabel} root)`}</dd>
              {(["Stream", "Module", "Milestone"] as const).map((l) => <span key={l} style={{ display: "contents" }}><dt>{l}</dt><dd>{it.meta?.find((m) => m.label === l)?.value ?? "–"}</dd></span>)}
            </dl>
          )}
          <div className="fld dl-tagbox">Tags
            <TagEditor entity="DOCUMENT" id={it.id} tags={d.tagChips} options={ctx.allTags} canEdit={ctx.mayTag} />
          </div>
          {d.canDelete && (
            <div className="dl-danger">
              {!confirmDel ? <button type="button" className="btn danger sm" onClick={() => setConfirmDel(true)}>Delete Document…</button> : (
                <form action={deleteDocument} className="dl-confirm">
                  <input type="hidden" name="id" value={it.id} />
                  <span className="small">Delete {it.ref ?? "this document"} and all {d.versions.length} version{d.versions.length === 1 ? "" : "s"}?</span>
                  <button className="btn danger sm">Delete</button>
                  <button type="button" className="btn sm" onClick={() => setConfirmDel(false)}>Cancel</button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "versions" && d && (
        <div className="dl-sec">
          <ol className="dl-versions">
            {d.versions.map((v) => (
              <li key={v.id}>
                <div><b>v{v.version}</b>{v.version === it.version && <span className="loz done" style={{ marginLeft: 6 }}>Current</span>} <a href={fileUrl(v.id)} className="dl-break">{v.fileName}</a></div>
                <div className="muted small">{fmtDate(v.uploaded)} · {v.by || "–"} · {fmtSize(v.size)}</div>
                {v.note && <div className="small">{v.note}</div>}
              </li>
            ))}
          </ol>
          {d.canEdit && (
            <>
              <h2 className="dl-h">Upload New Version</h2>
              <NewVersion ctx={ctx} id={it.id} next={(it.version ?? 0) + 1} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function NewVersion({ ctx, id, next }: { ctx: LibraryContext; id: string; next: number }) {
  const [fileName, setFileName] = useState("");
  return (
    <form action={uploadDocument} className="dl-form">
      <input type="hidden" name="programId" value={ctx.programId} />
      <input type="hidden" name="documentId" value={id} />
      <label className={`dl-drop sm${fileName ? " has" : ""}`}>
        <Upload size={16} aria-hidden />
        <span>{fileName || "Choose the new file or drop it here"}</span>
        <input type="file" name="file" accept={ctx.accept} required onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")} />
      </label>
      <F label="What Changed"><input name="note" placeholder="Optional" maxLength={300} /></F>
      <div className="dl-actions"><button className="btn primary">Upload Version {next}</button></div>
    </form>
  );
}

/** Full-screen viewer: fills the window and asks the browser for full screen. Esc or Close returns to the list. */
function PopOut({ it, onClose, onNewTab, onDownload, onPrint }: { it: ExplorerItem; onClose: () => void; onNewTab: () => void; onDownload: () => void; onPrint: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.requestFullscreen?.().catch(() => { /* the overlay still fills the window */ });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const fs = () => { if (!document.fullscreenElement) onClose(); };
    window.addEventListener("keydown", esc);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      window.removeEventListener("keydown", esc);
      document.removeEventListener("fullscreenchange", fs);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [onClose]);
  return (
    <div className="dl-pop" ref={ref} role="dialog" aria-modal="true" aria-label={`${it.name}, full screen`}>
      <div className="dl-pop-bar">
        <FileIcon item={it} size={20} />
        <b className="dl-pop-title">{it.name}</b>
        <span className="muted small">{[it.ref, it.version && `v${it.version}`].filter(Boolean).join(" · ")}</span>
        <span className="xp-gap" />
        <button type="button" className="btn sm" onClick={onNewTab}><ExternalLink size={13} aria-hidden /> New Tab</button>
        <button type="button" className="btn sm" onClick={onDownload}><Download size={13} aria-hidden /> Download</button>
        <button type="button" className="btn sm" onClick={onPrint}><Printer size={13} aria-hidden /> Print</button>
        <button type="button" className="btn sm primary" onClick={onClose}><X size={13} aria-hidden /> Close</button>
      </div>
      <div className="dl-pop-body">{it.versionId && it.preview && <DocPreview versionId={it.versionId} preview={it.preview} name={it.name} tall />}</div>
    </div>
  );
}

/** Tag chips that open the tag search; a click on one doesn't select or open the row. */
function TagLinks({ tags }: { tags?: string[] }) {
  if (!tags?.length) return null;
  return <>{tags.map((t) => <Link key={t} className="tag xp-tag" href={tagHref(t)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>#{t}</Link>)}</>;
}
