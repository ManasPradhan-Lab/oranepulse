// One-line actions (Manas, 18 Dec; pulse-v1 meet.js maParse): "Send vendor list @Selam fri" -> title, owner, due.
// Owner: "@" + first name, full name or the start of any name. Due: a trailing day word (today, tomorrow, mon..sun,
// next week, eow), "+3", "+2w", a quick date such as 2512, or "due/by <any of those>". Pure, used in the browser
// for the live preview and unit-tested.
import { parseDateInput } from "@/lib/dates";

const WD = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY = 864e5;
const today0 = (now: Date) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

/** Due date for a word, as YYYY-MM-DD, or "" when it is not a date. */
export function dueWord(v: string, now = new Date()): string {
  const s = v.trim().toLowerCase();
  const t = today0(now);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (!s) return "";
  if (s === "tomorrow" || s === "tm") return iso(new Date(t.getTime() + DAY));
  if (s === "next week" || s === "nw") { const n = ((8 - t.getUTCDay()) % 7) || 7; return iso(new Date(t.getTime() + n * DAY)); }
  if (s === "eow" || s === "end of week") return dueWord("fri", now);
  const i = WD.findIndex((w) => s.startsWith(w));
  if (i >= 0 && /^[a-z]+$/.test(s)) { const n = ((i - t.getUTCDay() + 7) % 7) || 7; return iso(new Date(t.getTime() + n * DAY)); }
  const rel = s.match(/^\+(\d{1,3})([dwm])$/);
  if (rel) {
    const n = Number(rel[1]);
    if (rel[2] === "d") return iso(new Date(t.getTime() + n * DAY));
    if (rel[2] === "w") return iso(new Date(t.getTime() + n * 7 * DAY));
    const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + n); return iso(d);
  }
  const d = parseDateInput(s, now);
  return d ? iso(d) : "";
}

type Person = { id: string; name: string };

export function findPerson(q: string, pool: Person[]): Person | undefined {
  const k = q.toLowerCase().replace(/[._]/g, " ");
  const first = (n: string) => n.split(" ")[0].toLowerCase();
  return pool.find((p) => p.name.toLowerCase() === k) ?? pool.find((p) => first(p.name) === k)
    ?? pool.find((p) => p.name.toLowerCase().startsWith(k)) ?? pool.find((p) => p.name.toLowerCase().split(" ").some((w) => w.startsWith(k)));
}

export function parseAction(text: string, pool: Person[], now = new Date()): { title: string; owner?: Person; due: string } {
  let t = ` ${text} `;
  let owner: Person | undefined;
  const at = t.match(/\s@([A-Za-z][\w.]*(?:\s[A-Z][a-z]+)?)/);
  if (at) {
    let raw = at[1];
    let p = findPerson(raw, pool);
    if (!p && raw.includes(" ")) { raw = raw.split(" ")[0]; p = findPerson(raw, pool); }
    if (p) { owner = p; t = t.replace("@" + raw, " "); }
  }
  let due = "";
  const dm = t.match(/\s(?:due|by)\s+(next week|end of week|[+]?\w+(?:[/.\s]\w+)?)\s*$/i)
    ?? t.match(/\s(today|tomorrow|next week|eow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|\+\d+[dwm]?|\d{4})\s*$/i);
  if (dm) {
    const word = /^\+\d+$/.test(dm[1]) ? dm[1] + "d" : dm[1];
    const d = word.toLowerCase() === "today" ? today0(now).toISOString().slice(0, 10) : dueWord(word, now);
    if (d) { due = d; t = t.slice(0, dm.index); }
  }
  return { title: t.replace(/\s+/g, " ").trim(), owner, due };
}
