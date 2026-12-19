"use client";
// Documents explorer (Manas 19 Dec: "like Windows Explorer"): Icons or Details view, a preview pane, double-click
// to open (folders open, PDFs/images/Word/Excel open in the viewer, other files download to open in their own app),
// right-click menu, keyboard (arrows, Enter, Space for preview, Ctrl/Cmd+P to print) and printing from the list.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { tagHref } from "@/lib/tags";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive, ArrowDown, ArrowUp, Download, ExternalLink, File, FileImage, FileSpreadsheet, FileText, Folder, FolderLock,
  LayoutGrid, List, Mail, PanelRight, Presentation, Printer, Info,
} from "lucide-react";

export type PreviewKind = "pdf" | "image" | "html" | "none";

export type ExplorerItem = {
  kind: "folder" | "doc";
  id: string;
  name: string;
  /** Where Open goes: ?folder=… for folders, ?doc=… (the document page) for documents. */
  href: string;
  ref?: string;
  type?: string;
  version?: number;
  /** ISO date of the last change. */
  updated?: string;
  by?: string;
  size?: number;
  fileName?: string;
  /** Current version id, used by the file, preview and print routes. */
  versionId?: string;
  preview?: PreviewKind;
  /** Show the image itself as its icon (off in the Financial Vault, where every open is audited). */
  thumb?: boolean;
  internal?: boolean;
  /** Files in a folder. */
  count?: number;
  /** Folder path, shown in search results. */
  location?: string;
  tags?: string[];
  meta?: { label: string; value: string }[];
};

type View = "icons" | "details";
type SortKey = "name" | "ref" | "type" | "version" | "updated" | "by" | "size";

const ext = (n?: string) => n?.split(".").pop()?.toLowerCase() ?? "";
const fmtSize = (n?: number) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}-${d.toLocaleString("en-GB", { month: "short" })}-${d.getFullYear()}`;
};

export const fileUrl = (versionId: string, inline = false) => `/api/documents/${versionId}${inline ? "?inline=1" : ""}`;
export const previewUrl = (versionId: string) => `/api/documents/${versionId}/preview`;

/** Icon and colour class for a file, by extension. */
function iconFor(it: Pick<ExplorerItem, "kind" | "fileName" | "internal">) {
  if (it.kind === "folder") return { Icon: it.internal ? FolderLock : Folder, cls: "ft-folder" };
  const e = ext(it.fileName);
  if (e === "pdf") return { Icon: FileText, cls: "ft-pdf" };
  if (e === "doc" || e === "docx") return { Icon: FileText, cls: "ft-word" };
  if (["xls", "xlsx", "csv"].includes(e)) return { Icon: FileSpreadsheet, cls: "ft-excel" };
  if (e === "ppt" || e === "pptx") return { Icon: Presentation, cls: "ft-ppt" };
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(e)) return { Icon: FileImage, cls: "ft-image" };
  if (e === "zip") return { Icon: Archive, cls: "ft-other" };
  if (e === "msg" || e === "eml") return { Icon: Mail, cls: "ft-other" };
  if (e === "txt") return { Icon: FileText, cls: "ft-other" };
  return { Icon: File, cls: "ft-other" };
}

export function FileIcon({ item, size }: { item: Pick<ExplorerItem, "kind" | "fileName" | "internal">; size: number }) {
  const { Icon, cls } = iconFor(item);
  return <Icon size={size} strokeWidth={1.4} className={`ft ${cls}`} aria-hidden />;
}

/**
 * Prints a document from the page: loads it in an off-screen frame and calls print() on it. PDFs print through the
 * browser's PDF viewer; Word, Excel, CSV, text and images print from the read-only preview page. If the browser
 * refuses (some Safari versions with PDFs), the file opens in a new tab to print from there.
 */
export function printDocument(versionId: string, preview: PreviewKind) {
  if (preview === "none") return;
  const src = preview === "pdf" ? fileUrl(versionId, true) : previewUrl(versionId);
  const old = document.getElementById("doc-print-frame");
  old?.remove();
  const f = document.createElement("iframe");
  f.id = "doc-print-frame";
  f.title = "Print";
  f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  f.src = src;
  f.onload = () => {
    setTimeout(() => {
      try {
        f.contentWindow!.focus();
        f.contentWindow!.print();
      } catch {
        window.open(src, "_blank", "noopener");
      }
    }, preview === "pdf" ? 600 : 150);
  };
  document.body.appendChild(f);
}

/** The preview of one file: the browser's PDF viewer, the image, or the read-only HTML preview. */
export function DocPreview({ versionId, preview, name, tall }: { versionId: string; preview: PreviewKind; name: string; tall?: boolean }) {
  const cls = tall ? "preview" : "xp-frame";
  if (preview === "pdf") return <iframe key={versionId} className={cls} src={fileUrl(versionId, true)} title={`Preview of ${name}`} />;
  if (preview === "image")
    return (
      <div className={tall ? "xp-imgbox tall" : "xp-imgbox"}>
        {/* eslint-disable-next-line @next/next/no-img-element -- permission-checked file route, not a static asset */}
        <img src={fileUrl(versionId, true)} alt={name} />
      </div>
    );
  if (preview === "html") return <iframe key={versionId} className={cls} src={previewUrl(versionId)} title={`Preview of ${name}`} />;
  return <p className="muted xp-nopreview">No preview for this file type. Open it to download, and it opens in its own app (Word, PowerPoint, Outlook…).</p>;
}

/** Print button for the document page. */
export function PrintButton({ versionId, preview }: { versionId: string; preview: PreviewKind }) {
  if (preview === "none") return null;
  return (
    <button type="button" className="btn xp-ib" onClick={() => printDocument(versionId, preview)}>
      <Printer size={14} aria-hidden /> Print
    </button>
  );
}

function readPref<T extends string>(key: string, allowed: T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const v = window.localStorage.getItem(key) as T | null;
  return v && allowed.includes(v) ? v : fallback;
}

export default function DocExplorer({ items, emptyText, search }: { items: ExplorerItem[]; emptyText: string; search?: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<View>("details");
  const [pane, setPane] = useState(true);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [selId, setSelId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Remember the view and the preview pane between visits (like Explorer does per user).
  useEffect(() => {
    setView(readPref<View>("pulse-docs-view", ["icons", "details"], "details"));
    setPane(readPref("pulse-docs-pane", ["on", "off"], "on") === "on");
  }, []);
  const chooseView = (v: View) => { setView(v); localStorage.setItem("pulse-docs-view", v); };
  const togglePane = () => { setPane((p) => { localStorage.setItem("pulse-docs-pane", p ? "off" : "on"); return !p; }); };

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
    // Folders always come first, as in Explorer.
    return [...items.filter((i) => i.kind === "folder").sort(cmp), ...items.filter((i) => i.kind === "doc").sort(cmp)];
  }, [items, sort]);

  const sel = sorted.find((i) => i.id === selId) ?? null;

  const open = useCallback((it: ExplorerItem, newTab = false) => {
    if (it.kind === "folder") return router.push(it.href);
    if (newTab && it.versionId && it.preview && it.preview !== "none") {
      window.open(it.preview === "pdf" || it.preview === "image" ? fileUrl(it.versionId, true) : previewUrl(it.versionId), "_blank", "noopener");
      return;
    }
    // Files the browser can't show open in their own app: download them.
    if (it.preview === "none" && it.versionId) { window.location.href = fileUrl(it.versionId); return; }
    router.push(it.href);
  }, [router]);

  const print = (it: ExplorerItem | null) => { if (it?.versionId && it.preview) printDocument(it.versionId, it.preview); };

  // Close the context menu on any click or Escape.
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
    const move = (n: number) => { e.preventDefault(); const it = sorted[Math.max(0, Math.min(sorted.length - 1, (i < 0 ? 0 : i + n)))]; setSelId(it.id); document.getElementById(`xp-${it.id}`)?.scrollIntoView({ block: "nearest" }); };
    if (e.key === "ArrowDown") move(cols);
    else if (e.key === "ArrowUp") move(-cols);
    else if (e.key === "ArrowRight" && view === "icons") move(1);
    else if (e.key === "ArrowLeft" && view === "icons") move(-1);
    else if (e.key === "Home") move(-sorted.length);
    else if (e.key === "End") move(sorted.length);
    else if (e.key === "Enter" && sel) { e.preventDefault(); open(sel); }
    else if (e.key === " " && sel) { e.preventDefault(); if (!pane) togglePane(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p" && sel?.kind === "doc" && sel.preview !== "none") { e.preventDefault(); print(sel); }
  };

  const itemProps = (it: ExplorerItem) => ({
    id: `xp-${it.id}`,
    onClick: (e: React.MouseEvent) => { e.preventDefault(); setSelId(it.id); },
    onDoubleClick: (e: React.MouseEvent) => { e.preventDefault(); open(it); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); setSelId(it.id); setMenu({ x: e.clientX, y: e.clientY, id: it.id }); },
  });

  const th = (key: SortKey, label: string, cls?: string) => (
    <th className={cls} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="xp-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
        {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );

  const menuItem = menu ? sorted.find((i) => i.id === menu.id) : null;
  const canPrint = sel?.kind === "doc" && !!sel.versionId && sel.preview !== "none";
  const showTags = items.some((i) => i.tags?.length);

  return (
    <div className="xp" ref={boxRef}>
      <div className="xp-toolbar" role="toolbar" aria-label="Explorer">
        <div className="xp-seg" role="group" aria-label="View">
          <button type="button" className={`btn sm${view === "icons" ? " on" : ""}`} aria-pressed={view === "icons"} onClick={() => chooseView("icons")} title="Icons view">
            <LayoutGrid size={14} aria-hidden /> Icons
          </button>
          <button type="button" className={`btn sm${view === "details" ? " on" : ""}`} aria-pressed={view === "details"} onClick={() => chooseView("details")} title="List view with details">
            <List size={14} aria-hidden /> List
          </button>
        </div>
        <button type="button" className={`btn sm${pane ? " on" : ""}`} aria-pressed={pane} onClick={togglePane} title="Preview pane (Space)">
          <PanelRight size={14} aria-hidden /> Preview
        </button>
        <span className="xp-gap" />
        <button type="button" className="btn sm" disabled={!sel} onClick={() => sel && open(sel)} title="Open (Enter or double-click)">Open</button>
        <button type="button" className="btn sm" disabled={sel?.kind !== "doc" || !sel.versionId} onClick={() => sel?.versionId && (window.location.href = fileUrl(sel.versionId))} title="Download">
          <Download size={14} aria-hidden /> Download
        </button>
        <button type="button" className="btn sm" disabled={!canPrint} onClick={() => print(sel)} title={canPrint || !sel ? "Print (Ctrl/Cmd+P)" : "This file type can't be printed from Pulse. Download it and print from its app."}>
          <Printer size={14} aria-hidden /> Print
        </button>
      </div>

      <div className={`xp-body${pane ? " with-pane" : ""}`}>
        <div className="xp-list" tabIndex={0} onKeyDown={onKey} aria-label="Files and folders" onClick={(e) => { if (e.target === e.currentTarget) setSelId(null); }}>
          {!sorted.length && <p className="muted" style={{ padding: 12 }}>{emptyText}</p>}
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
                  {th("ref", "Reference", "c-ref")}{th("type", "Type")}{th("version", "Version", "c-ver")}{th("updated", "Modified", "c-mod")}{th("by", "By", "c-by")}{th("size", "Size", "num c-size")}
                  {showTags && <th>Tags</th>}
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
                    {showTags && <td className="xp-tags"><TagLinks tags={it.tags} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {pane && (
          <aside className="xp-pane" aria-label="Preview">
            {!sel ? <p className="muted xp-nopreview">Select a file to preview it.</p> : (
              <>
                <div className="xp-pane-head">
                  <FileIcon item={sel} size={28} />
                  <div style={{ minWidth: 0 }}>
                    <b className="xp-pane-title">{sel.name}</b>
                    <div className="muted small">
                      {sel.kind === "folder" ? `Folder · ${sel.count ?? 0} files` : [sel.ref, sel.version && `v${sel.version}`, fmtSize(sel.size), fmtDate(sel.updated), sel.by].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                </div>
                {sel.kind === "doc" && (
                  <div className="xp-pane-actions">
                    <button type="button" className="btn sm primary" onClick={() => open(sel)}>Open</button>
                    {sel.preview && sel.preview !== "none" && sel.versionId && (
                      <button type="button" className="btn sm" onClick={() => open(sel, true)} title="Open in a new tab"><ExternalLink size={13} aria-hidden /> New Tab</button>
                    )}
                    {canPrint && <button type="button" className="btn sm" onClick={() => print(sel)}><Printer size={13} aria-hidden /> Print</button>}
                    <Link className="btn sm" href={sel.href} title="Versions, details and upload a new version"><Info size={13} aria-hidden /> Details</Link>
                  </div>
                )}
                {(sel.tags?.length || sel.meta?.length) ? (
                  <div className="xp-pane-meta small">
                    {sel.meta?.map((m) => <div key={m.label}><span className="muted">{m.label}</span> {m.value}</div>)}
                    {!!sel.tags?.length && <div className="xp-tags"><span className="muted">Tags</span> <TagLinks tags={sel.tags} /></div>}
                  </div>
                ) : null}
                {sel.kind === "doc" && sel.versionId && sel.preview
                  ? <DocPreview versionId={sel.versionId} preview={sel.preview} name={sel.name} />
                  : sel.kind === "folder" ? <p className="muted xp-nopreview">Double-click to open the folder.</p> : null}
              </>
            )}
          </aside>
        )}
      </div>

      <div className="xp-status muted small" aria-live="polite">
        {sorted.length} {sorted.length === 1 ? "item" : "items"}
        {sel && <> · 1 selected{sel.kind === "doc" && sel.size != null ? ` · ${fmtSize(sel.size)}` : ""}</>}
        <span className="xp-hint">Double-click or Enter to open · right-click for more</span>
      </div>

      {menu && menuItem && (
        <ul className="xp-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 220) }} onClick={(e) => e.stopPropagation()}>
          <li><button type="button" role="menuitem" onClick={() => { setMenu(null); open(menuItem); }}><b>Open</b></button></li>
          {menuItem.kind === "doc" && menuItem.versionId && menuItem.preview !== "none" && (
            <li><button type="button" role="menuitem" onClick={() => { setMenu(null); open(menuItem, true); }}>Open in New Tab</button></li>
          )}
          {menuItem.kind === "doc" && menuItem.versionId && (
            <li><button type="button" role="menuitem" onClick={() => { setMenu(null); window.location.href = fileUrl(menuItem.versionId!); }}>Download</button></li>
          )}
          {menuItem.kind === "doc" && menuItem.versionId && menuItem.preview !== "none" && (
            <li><button type="button" role="menuitem" onClick={() => { setMenu(null); print(menuItem); }}>Print</button></li>
          )}
          <li><button type="button" role="menuitem" onClick={() => { setMenu(null); if (!pane) togglePane(); }}>Preview</button></li>
          {menuItem.kind === "doc" && <li><button type="button" role="menuitem" onClick={() => { setMenu(null); router.push(menuItem.href); }}>Details and Versions</button></li>}
        </ul>
      )}
    </div>
  );
}

/** Tag chips that open the tag search; a click on one doesn't select or open the row. */
function TagLinks({ tags }: { tags?: string[] }) {
  if (!tags?.length) return null;
  return <>{tags.map((t) => <Link key={t} className="tag xp-tag" href={tagHref(t)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>#{t}</Link>)}</>;
}
