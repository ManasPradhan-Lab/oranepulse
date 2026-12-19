"use client";
import { useEffect } from "react";

/**
 * Click-to-sort on every plain table in the app (Manas, 19 Dec): click a column header for
 * ascending, click again for descending. It works on the rendered rows, so no page needs code.
 * Left out: editable grids (inputs in the body), grouped/tree tables (colspan or rowspan in the body,
 * or tr.group rows), multi-row headers, and any table or header marked data-nosort.
 * A cell can give its own sort key with data-sort="..." (a number or text).
 * With canExport (Program/Delivery Manager and above, src/lib/listExport.ts) each list table also gets an
 * Excel button that downloads the rows as shown: filtered and in the current sort order (/api/list-export).
 */
const SKIP = ".sg-table, .cg-table, .areg, [data-nosort]";
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function eligible(t: HTMLTableElement): boolean {
  if (t.matches(SKIP) || !t.tHead || t.tHead.rows.length !== 1 || t.tBodies.length !== 1) return false;
  const body = t.tBodies[0];
  if (body.rows.length < 2) return false;
  if (body.querySelector("input, select, textarea, tr.group, td[colspan], td[rowspan], th[colspan], th[rowspan]")) return false;
  if (t.tHead.querySelector("[colspan], [rowspan]")) return false;
  return true;
}

/** Turns a cell's text into a sortable key: dates, then numbers (money, %, 2/10), then text. */
function key(cell: Element | undefined): { n: number | null; s: string } {
  if (!cell) return { n: null, s: "" };
  const raw = ((cell as HTMLElement).dataset.sort ?? cell.textContent ?? "").trim();
  if (!raw || raw === "—" || raw === "-") return { n: null, s: "" };
  const d = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})/.exec(raw);
  if (d) {
    const m = MONTHS.indexOf(d[2].toLowerCase());
    if (m >= 0) return { n: Date.UTC(+d[3], m, +d[1]), s: raw };
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return { n: Date.UTC(+iso[1], +iso[2] - 1, +iso[3]), s: raw };
  const num = /^(?:[₹$€£]|USD|INR|EUR|GBP)?\s*([-+]?\d[\d,]*(?:\.\d+)?)\s*([kKmM](?![a-z]))?/.exec(raw);
  if (num) {
    let n = parseFloat(num[1].replace(/,/g, ""));
    if (num[2] && /k/i.test(num[2])) n *= 1e3;
    if (num[2] && /m/i.test(num[2])) n *= 1e6;
    if (!isNaN(n)) return { n, s: raw };
  }
  return { n: null, s: raw.toLowerCase() };
}

/** Tables worth an Excel button: a header row and body rows, not an editable grid. */
const exportable = (t: HTMLTableElement) =>
  !t.matches(SKIP) && !!t.tHead && t.tBodies.length > 0 && !t.tBodies[0].querySelector("input, select, textarea") && t.tBodies[0].rows.length > 0;

const text = (c: Element) => ((c as HTMLElement).innerText ?? c.textContent ?? "").replace(/\s+/g, " ").trim();

function titleFor(t: HTMLTableElement): string {
  const head = t.closest(".widget")?.querySelector(":scope > header");
  const h1 = document.querySelector("main h1");
  return [h1 && text(h1), head && text(head)].filter(Boolean).join(" ") || document.title;
}

async function download(t: HTMLTableElement, btn: HTMLButtonElement) {
  const hrow = t.tHead!.rows[t.tHead!.rows.length - 1];
  // columns hidden on screen (a Columns picker) are left out, like hidden rows
  const keep = Array.from(hrow.cells).map((c) => getComputedStyle(c).display !== "none");
  const headers = Array.from(hrow.cells).filter((_, i) => keep[i]).map(text);
  const rows = Array.from(t.tBodies).flatMap((b) => Array.from(b.rows))
    .filter((r) => (r as HTMLElement).offsetParent !== null)
    .map((r) => Array.from(r.cells).filter((_, i) => keep[i] ?? true).map(text));
  const title = titleFor(t);
  btn.disabled = true;
  try {
    const res = await fetch("/api/list-export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, headers, rows }) });
    if (!res.ok) throw new Error(await res.text());
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = (res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]) ?? "Orane-Pulse.xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) {
    console.error("Excel download failed", e);
    btn.textContent = "Download failed";
  } finally {
    btn.disabled = false;
  }
}

const owner = new WeakMap<Element, HTMLTableElement>();
const WRAP = ".scroll-x, .table-scroll";

/** Skip tables whose page already has its own Excel export (e.g. Tasks), or marked data-noexport. */
function hasOwnExport(t: HTMLTableElement): boolean {
  if (t.closest("[data-noexport]")) return true;
  const w = t.closest(".widget") ?? t.parentElement;
  const near = [w, w?.previousElementSibling].filter(Boolean) as Element[];
  return near.some((x) => Array.from(x.querySelectorAll("a, button")).some((b) => !b.classList.contains("tbl-xl") && /excel|export/i.test(b.textContent ?? "")));
}

function addButton(t: HTMLTableElement) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn tbl-xl";
  btn.textContent = "⤓ Excel";
  btn.title = "Download these rows to Excel, as filtered and sorted";
  btn.addEventListener("click", () => void download(t, btn));
  owner.set(btn, t);
  t.dataset.xl = "1";
  // Put it at the end of the filter row or header just above the table; else in a slim row of its own.
  const anchor = t.parentElement?.matches(WRAP) ? t.parentElement : t;
  let prev = anchor.previousElementSibling;
  if (prev?.classList.contains("tbl-xl")) prev = null;
  const box = anchor.parentElement ? getComputedStyle(anchor.parentElement).display : "";
  if (prev && (prev.matches("form, header, .filters, .form-row") )) {
    btn.classList.add("in-row");
    prev.appendChild(btn);
  } else if (/grid|flex/.test(box)) {
    // In a grid or flex layout (e.g. two columns side by side) a row of its own would become a column of its own,
    // stretched tall beside the table. Keep the button with its table instead, in a caption above the header.
    const cap = document.createElement("caption");
    cap.className = "tbl-cap";
    cap.appendChild(btn);
    owner.set(cap, t);
    t.prepend(cap);
  } else {
    const bar = document.createElement("div");
    bar.className = "tbl-tools";
    bar.appendChild(btn);
    owner.set(bar, t);
    anchor.before(bar);
  }
}

function mark(root: ParentNode, canExport: boolean) {
  // Drop buttons whose table went away (React re-rendered the page).
  root.querySelectorAll(".tbl-tools, .tbl-cap, .tbl-xl").forEach((x) => { const t = owner.get(x); if (!t || !t.isConnected) x.remove(); });
  root.querySelectorAll<HTMLTableElement>("main table").forEach((t) => {
    t.classList.toggle("sortable", eligible(t));
    if (canExport && !t.dataset.xl && exportable(t) && !hasOwnExport(t)) addButton(t);
  });
}

export function SortableTables({ canExport = false }: { canExport?: boolean }) {
  useEffect(() => {
    mark(document, canExport);
    let timer = 0;
    const mo = new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => mark(document, canExport), 150); });
    mo.observe(document.body, { childList: true, subtree: true });

    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const onClick = (e: MouseEvent) => {
      const th = (e.target as Element).closest?.("thead th") as HTMLTableCellElement | null;
      if (!th || th.hasAttribute("data-nosort") || (e.target as Element).closest("a, button, input, select, label")) return;
      const table = th.closest("table") as HTMLTableElement | null;
      if (!table || !eligible(table)) return;
      const col = th.cellIndex;
      const dir = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
      th.parentElement?.querySelectorAll("th[aria-sort]").forEach((x) => x.removeAttribute("aria-sort"));
      th.setAttribute("aria-sort", dir);
      const body = table.tBodies[0];
      const sign = dir === "ascending" ? 1 : -1;
      const rows = Array.from(body.rows).map((r, i) => ({ r, i, k: key(r.cells[col]) }));
      rows.sort((a, b) => {
        // Blanks always go last, whichever way.
        const ea = a.k.n === null && !a.k.s, eb = b.k.n === null && !b.k.s;
        if (ea !== eb) return ea ? 1 : -1;
        let c = 0;
        if (a.k.n !== null && b.k.n !== null) c = a.k.n - b.k.n;
        else if (a.k.n !== null) c = -1;
        else if (b.k.n !== null) c = 1;
        else c = coll.compare(a.k.s, b.k.s);
        return c ? c * sign : a.i - b.i;
      });
      const frag = document.createDocumentFragment();
      rows.forEach((x) => frag.appendChild(x.r));
      body.appendChild(frag);
    };
    document.addEventListener("click", onClick);
    return () => { mo.disconnect(); clearTimeout(timer); document.removeEventListener("click", onClick); };
  }, [canExport]);
  return null;
}
