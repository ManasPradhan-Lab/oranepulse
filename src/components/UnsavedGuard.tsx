"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { confirmLeave, isDirty, markAllClean, noteEdit, saveStarted } from "@/lib/unsaved";

/**
 * Warns before leaving a page with unsaved edits (Manas, 19 Dec): links (sidebar, breadcrumbs, top bar),
 * browser Back/Forward, and closing or reloading the tab. An edit is any typing or change in a field inside the
 * page, except filters and search boxes (GET forms, search inputs, data-nodirty). The page is clean again when a
 * form is submitted, or when a save request (a server action or a POST to /api) sent after the last edit comes
 * back OK; so auto-saving grids only warn while their save is still pending.
 */
const BACKGROUND = /^\/api\/(presence|push|ask|search|list-export|log\/feed|team)\b/;
/** A GET form that is not a React server-action form (those render action="javascript:…") is a filter. */
const isGetForm = (f: HTMLFormElement | null | undefined) => !!f && f.method === "get" && !(f.getAttribute("action") ?? "").startsWith("javascript:");
const isFilter = (el: Element) =>
  !!el.closest("[data-nodirty], .cbx-input, .top, .statusbar") ||
  (el instanceof HTMLInputElement && (el.type === "search" || /search|find|filter/i.test(`${el.placeholder} ${el.name}`))) ||
  isGetForm((el as HTMLInputElement).form);

export function UnsavedGuard() {
  const path = usePathname();
  useEffect(() => { markAllClean(); }, [path]); // a new page starts clean

  useEffect(() => {
    const onEdit = (e: Event) => {
      const t = e.target as Element | null;
      if (!t || !t.closest("main") || !t.matches("input, select, textarea, [contenteditable]")) return;
      if (t instanceof HTMLInputElement && ["button", "submit", "reset", "file"].includes(t.type)) return;
      if (isFilter(t)) return;
      noteEdit();
    };
    const onSubmit = (e: Event) => {
      if (!isGetForm(e.target as HTMLFormElement)) markAllClean();
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // same page (#hash)
      if (url.pathname.startsWith("/api/")) return; // downloads
      if (!confirmLeave()) { e.preventDefault(); e.stopPropagation(); }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // Back/Forward: ask before the router sees it; on "stay", step forward again (assumes Back, the usual case).
    let skip = false;
    const onPop = (e: PopStateEvent) => {
      if (skip) { skip = false; e.stopImmediatePropagation(); return; }
      if (!isDirty()) return;
      if (confirmLeave()) return;
      e.stopImmediatePropagation();
      skip = true;
      history.go(1);
    };
    // Save requests: server actions (Next-Action header) and POST/PUT/PATCH/DELETE to our own /api, minus background calls.
    const orig = window.fetch;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : null;
      const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
      const h = new Headers(init?.headers ?? req?.headers);
      let url: URL | null = null;
      try { url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href); } catch { /* ignore */ }
      const own = !!url && url.origin === location.origin;
      const save = own && method !== "GET" && method !== "HEAD" && (h.has("next-action") || (url!.pathname.startsWith("/api/") && !BACKGROUND.test(url!.pathname)));
      if (!save) return orig(input, init);
      const done = saveStarted();
      return orig(input, init).then((r) => { done(r.ok); return r; }, (err) => { done(false); throw err; });
    };
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("popstate", onPop, true);
    return () => {
      window.fetch = orig;
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("popstate", onPop, true);
    };
  }, []);
  return null;
}
