"use client";
// Personal sticky notes (pulse-v1 shell.js). Q opens the dock and focuses a new note; Ctrl/⌘ Enter saves.
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { addNote, deleteNote } from "@/server/insight/actions";

export type Note = { id: string; text: string; color: string; page: string | null; createdAt: string };
const COLORS: Record<string, string> = { y: "var(--note-y)", b: "var(--note-b)", g: "var(--note-g)", p: "var(--note-p)" };
const when = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function StickyNotes({ initial }: { initial: Note[] }) {
  const [notes, setNotes] = useState(initial);
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState("y");
  const [text, setText] = useState("");
  const [, start] = useTransition();
  const ta = useRef<HTMLTextAreaElement>(null);
  const path = usePathname();
  useEffect(() => {
    const o = () => { setOpen(true); setTimeout(() => ta.current?.focus(), 0); };
    const c = () => setOpen(false);
    window.addEventListener("pulse:notes", o);
    window.addEventListener("pulse:close", c);
    return () => { window.removeEventListener("pulse:notes", o); window.removeEventListener("pulse:close", c); };
  }, []);
  const save = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    start(async () => { const n = await addNote({ text: t, color, page: path }); setNotes((x) => [n, ...x]); });
  };
  return (
    <>
      <button type="button" className="note-fab" onClick={() => setOpen(!open)} aria-expanded={open} title="Sticky Notes (Q)">✎ Notes{notes.length ? ` · ${notes.length}` : ""}</button>
      {open && (
        <aside className="note-dock" aria-label="Sticky notes">
          <header><b>Sticky Notes</b><span className="muted small">Only you see these</span><button className="x" aria-label="Close" onClick={() => setOpen(false)}>×</button></header>
          <textarea ref={ta} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a note… (Ctrl Enter to save)" rows={3} style={{ background: COLORS[color] }}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } if (e.key === "Escape") setOpen(false); }} />
          <div className="form-row">
            {Object.entries(COLORS).map(([k, v]) => <button key={k} type="button" className={`swatch ${color === k ? "on" : ""}`} style={{ background: v }} aria-label={`Colour ${k}`} onClick={() => setColor(k)} />)}
            <button type="button" className="btn primary" onClick={save}>Add Note</button>
          </div>
          <div className="notes">
            {notes.map((n) => (
              <div key={n.id} className="note" style={{ background: COLORS[n.color] ?? COLORS.y }}>
                <p>{n.text}</p>
                <small>{when(n.createdAt)}{n.page ? <> · <Link href={n.page}>{n.page}</Link></> : null}</small>
                <button className="x" aria-label="Delete note" onClick={() => { setNotes((x) => x.filter((y) => y.id !== n.id)); start(() => deleteNote(n.id)); }}>×</button>
              </div>
            ))}
            {!notes.length && <p className="muted small">No notes yet. Press Q anywhere to start one.</p>}
          </div>
        </aside>
      )}
    </>
  );
}
