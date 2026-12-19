"use client";
import { useEffect } from "react";

/**
 * Manas (19 Dec): any dropdown with more than five choices becomes a text box you can type in to search.
 * Works on every plain <select> in the app without page changes: the real <select> stays in the form (hidden,
 * so forms, server actions and React onChange keep working) and a text box drawn over its place filters the
 * options as you type. Up/Down move, Enter picks, Esc closes, Alt+Down opens; leaving the box without a pick
 * puts back the current choice. Left alone: multi-selects, list boxes (size > 1), selects in editable grids
 * (they have their own combobox), and anything marked data-nocbx.
 */
const MIN_OPTIONS = 6;
const SKIP = "[multiple], [size]:not([size='0']):not([size='1']), .sg-table select, .tg-box select, .cg-table select, [data-nocbx]";

type Item = { opt: HTMLOptionElement; group: string };
const boxFor = new WeakMap<HTMLSelectElement, HTMLInputElement>();
const selFor = new WeakMap<HTMLInputElement, HTMLSelectElement>();

const optText = (o: HTMLOptionElement | null | undefined) => (o ? (o.label || o.textContent || "").trim() : "");
const items = (s: HTMLSelectElement): Item[] =>
  Array.from(s.options).map((opt) => ({ opt, group: opt.parentElement instanceof HTMLOptGroupElement ? opt.parentElement.label : "" }));

/** The shown text of the select's current choice (a blank placeholder shows as empty with its text as hint). */
function sync(s: HTMLSelectElement, box: HTMLInputElement) {
  const o = s.selectedOptions[0];
  const placeholder = !o || o.value === "";
  box.value = placeholder ? "" : optText(o);
  box.placeholder = placeholder ? optText(o) || "Type to search…" : "Type to search…";
  box.disabled = s.disabled;
  box.required = s.required;
}

let list: HTMLUListElement | null = null;
let cur: { s: HTMLSelectElement; box: HTMLInputElement; shown: Item[]; at: number } | null = null;

function ensureList(): HTMLUListElement {
  if (list && list.isConnected) return list;
  list = document.createElement("ul");
  list.className = "cbx-list";
  list.setAttribute("role", "listbox");
  list.hidden = true;
  // mousedown, not click: keep focus in the box so blur doesn't close the list first.
  list.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const li = (e.target as Element).closest("li[data-i]") as HTMLElement | null;
    if (li && cur) pick(+li.dataset.i!);
  });
  document.body.appendChild(list);
  return list;
}

function place() {
  if (!cur || !list) return;
  const r = cur.box.getBoundingClientRect();
  const below = window.innerHeight - r.bottom;
  list.style.left = `${Math.max(4, r.left)}px`;
  list.style.minWidth = `${r.width}px`;
  if (below < 200 && r.top > below) { list.style.top = ""; list.style.bottom = `${window.innerHeight - r.top + 2}px`; list.style.maxHeight = `${Math.min(300, r.top - 8)}px`; }
  else { list.style.bottom = ""; list.style.top = `${r.bottom + 2}px`; list.style.maxHeight = `${Math.min(300, below - 8)}px`; }
}

function render(q: string) {
  if (!cur) return;
  const ul = ensureList();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = items(cur.s).filter((x) => !x.opt.disabled || x.opt.value === "");
  cur.shown = all.filter((x) => { const t = `${optText(x.opt)} ${x.group}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  const selIdx = cur.shown.findIndex((x) => x.opt.selected);
  cur.at = words.length ? 0 : Math.max(0, selIdx);
  ul.replaceChildren();
  let group = "";
  cur.shown.forEach((x, i) => {
    if (x.group && x.group !== group) {
      const g = document.createElement("li");
      g.className = "cbx-group";
      g.textContent = x.group;
      ul.appendChild(g);
    }
    group = x.group;
    const li = document.createElement("li");
    li.dataset.i = String(i);
    li.setAttribute("role", "option");
    li.textContent = optText(x.opt) || "\u00a0";
    if (x.opt.value === "") li.classList.add("cbx-blank");
    if (x.opt.disabled) li.classList.add("cbx-off");
    ul.appendChild(li);
  });
  if (!cur.shown.length) {
    const li = document.createElement("li");
    li.className = "cbx-none";
    li.textContent = "No match";
    ul.appendChild(li);
  }
  ul.hidden = false;
  place();
  highlight();
}

function highlight() {
  if (!cur || !list) return;
  list.querySelectorAll("li.on").forEach((x) => x.classList.remove("on"));
  const li = list.querySelector(`li[data-i="${cur.at}"]`);
  if (li) { li.classList.add("on"); li.scrollIntoView({ block: "nearest" }); }
}

function close(revert: boolean) {
  if (list) list.hidden = true;
  if (cur && revert) sync(cur.s, cur.box);
  cur = null;
}

function pick(i: number) {
  if (!cur) return;
  const x = cur.shown[i];
  const { s, box } = cur;
  if (!x || x.opt.disabled) return;
  close(false);
  if (s.value !== x.opt.value) {
    s.value = x.opt.value;
    // Bubbling change (and input) so forms, AutoSubmit and React onChange all see it.
    s.dispatchEvent(new Event("input", { bubbles: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }
  sync(s, box);
}

function open(box: HTMLInputElement, q = "") {
  const s = selFor.get(box);
  if (!s || s.disabled) return;
  cur = { s, box, shown: [], at: 0 };
  render(q);
}

function enhance(s: HTMLSelectElement) {
  const box = document.createElement("input");
  box.type = "text";
  box.className = "cbx-input";
  box.autocomplete = "off";
  box.spellcheck = false;
  box.setAttribute("role", "combobox");
  box.setAttribute("aria-autocomplete", "list");
  const label = s.getAttribute("aria-label") || s.title;
  if (label) box.setAttribute("aria-label", label);
  if (s.id) { box.id = `${s.id}--cbx`; document.querySelectorAll(`label[for="${CSS.escape(s.id)}"]`).forEach((l) => l.setAttribute("for", box.id)); }
  const w = s.getBoundingClientRect().width;
  if (w > 0) box.style.width = `${Math.max(90, Math.round(w))}px`;
  const cs = getComputedStyle(s);
  if (cs.width && /%$/.test(s.style.width)) box.style.width = s.style.width;
  if (s.closest("label") === null && cs.display === "block") box.style.display = "block";
  boxFor.set(s, box);
  selFor.set(box, s);
  s.dataset.cbx = "1";
  s.tabIndex = -1;
  s.setAttribute("aria-hidden", "true");
  s.after(box);
  sync(s, box);

  box.addEventListener("focus", () => { box.select(); open(box); });
  box.addEventListener("mousedown", () => { if (document.activeElement === box && !cur) open(box); });
  box.addEventListener("input", () => { if (!cur) open(box, box.value); else render(box.value); });
  box.addEventListener("blur", () => close(true));
  box.addEventListener("keydown", (e) => {
    if (!cur) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || (e.altKey && e.key === "ArrowDown")) { e.preventDefault(); open(box); }
      else if (e.key === "Enter") { e.preventDefault(); open(box); } // Enter in a pick list never submits its form (it made duplicate FRDs)
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); cur.at = Math.min(cur.shown.length - 1, cur.at + 1); highlight(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cur.at = Math.max(0, cur.at - 1); highlight(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(cur.at); }
    else if (e.key === "Escape") { e.preventDefault(); close(true); box.select(); }
    else if (e.key === "Tab") { if (box.value.trim() && cur.shown.length) pick(cur.at); else close(true); }
  });
  s.addEventListener("change", () => sync(s, box));
  s.addEventListener("focus", () => box.focus()); // a click on the select's <label> lands here
  s.form?.addEventListener("reset", () => setTimeout(() => sync(s, box)));
}

function scan() {
  // Boxes whose select went away (React re-rendered) are removed; live ones re-read the select's value.
  document.querySelectorAll<HTMLInputElement>("input.cbx-input").forEach((box) => {
    const s = selFor.get(box);
    if (!s || !s.isConnected || box.previousElementSibling !== s) { box.remove(); return; }
    if (document.activeElement !== box) sync(s, box);
  });
  document.querySelectorAll<HTMLSelectElement>("select").forEach((s) => {
    if (s.dataset.cbx && boxFor.get(s)?.isConnected) return;
    if (s.options.length < MIN_OPTIONS || s.matches(SKIP)) return;
    if (s.offsetParent === null && getComputedStyle(s).position !== "fixed") return; // not on screen yet (closed dialog, folded panel)
    enhance(s);
  });
}

export function SearchableSelects() {
  useEffect(() => {
    scan();
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = window.setTimeout(scan, 120); };
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open", "class", "style"] });
    const onScroll = () => place();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => { mo.disconnect(); clearTimeout(timer); window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", onScroll); };
  }, []);
  return null;
}
