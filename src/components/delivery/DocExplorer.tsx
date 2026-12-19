"use client";
// Shared pieces of the Documents library (DocLibrary.tsx): the item type, file icons, preview and print.
import { Archive, File, FileImage, FileSpreadsheet, FileText, Folder, FolderLock, Mail, Presentation, Printer } from "lucide-react";
import type { TagChip } from "@/lib/tags";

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
  /** Documents only: what the right-hand panel shows and edits. */
  info?: DocInfo;
};

/** A document's editable details, versions and rights, for the library's right-hand panel. */
export type DocInfo = {
  vault: string;
  folderId: string | null;
  kind: string | null;
  streamId: string | null;
  moduleId: string | null;
  milestoneId: string | null;
  tagChips: TagChip[];
  versions: { id: string; version: number; fileName: string; size: number; uploaded: string; by: string; note: string | null }[];
  link?: { href: string; label: string };
  /** May edit details and upload a new version. */
  canEdit: boolean;
  /** May delete the document and every version. */
  canDelete: boolean;
};

export const ext = (n?: string) => n?.split(".").pop()?.toLowerCase() ?? "";
export const fmtSize = (n?: number) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const fmtDate = (iso?: string) => {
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
  // tall: the pop-out viewer fills the screen.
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
