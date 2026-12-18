"use client";
// Action items (Manas, 18 Dec; pulse-v1 meet.js Actions v2): type "Send vendor list @Selam fri" and press Enter,
// or tap an attendee chip and a due chip. Owner and due date change inline; the linked task follows.
// "Make the selected line an action" in the notes fills this composer (event pulse:action-draft).
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addAction, toggleOptional, updateAction } from "@/server/meetings/actions";
import { dueWord, parseAction } from "@/server/meetings/quick-action";
import { formatDate } from "@/lib/dates";
import { DateInput } from "@/components/DateInput";

type Person = { id: string; name: string };
const first = (n: string) => n.split(" ")[0];

export function ActionComposer({ meetingId, attendees, pool, autoTask }: { meetingId: string; attendees: Person[]; pool: Person[]; autoTask: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [own, setOwn] = useState<string>("");
  const [due, setDue] = useState<string>(() => dueWord("+3d"));
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const on = (e: Event) => { setText((e as CustomEvent<string>).detail); setMsg("Check the owner and due date, then press Enter."); input.current?.focus(); };
    window.addEventListener("pulse:action-draft", on);
    return () => window.removeEventListener("pulse:action-draft", on);
  }, []);

  const p = parseAction(text, pool);
  const owner = p.owner ?? pool.find((x) => x.id === own);
  const when = p.due || due;
  const chips: [string, string][] = [["Today", dueWord("t") || new Date().toISOString().slice(0, 10)], ["Tomorrow", dueWord("tomorrow")], ["In 3 Days", dueWord("+3d")], ["Friday", dueWord("fri")], ["Next Week", dueWord("next week")]];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!p.title) { setMsg("Type what needs doing."); return; }
    if (!owner) { setMsg("Pick an owner: tap a name or type @name."); return; }
    start(async () => {
      const r = await addAction({ meetingId, title: p.title, ownerId: owner.id, due: when });
      if (!r.ok) { setMsg(r.error); return; }
      setMsg(`Assigned to ${first(owner.name)}, due ${formatDate(when)}${r.taskRef ? ` · task ${r.taskRef} on their MyPulse` : ""}`);
      setText(""); setOwn(""); setDue(dueWord("+3d"));
      router.refresh();
      input.current?.focus();
    });
  }

  return (
    <form onSubmit={submit} className="stack" style={{ marginTop: 10 }} autoComplete="off">
      <div className="form-row">
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="What needs doing? e.g. Share vendor master file @Selam fri" aria-label="New action" style={{ flex: 1, minWidth: 240 }} className="m6-input" />
        <button className="btn primary" disabled={pending}>Add Action</button>
      </div>
      <div className="form-row small">
        <b className="muted">Owner</b>
        {attendees.map((a) => <button type="button" key={a.id} className={`btn sm${owner?.id === a.id ? " primary" : ""}`} onClick={() => { setOwn(a.id); if (p.owner) setText(text.replace(/\s?@[A-Za-z][\w.]*(?:\s[A-Z][a-z]+)?/, "")); }}>{first(a.name)}</button>)}
        <select value={owner && !attendees.some((a) => a.id === owner.id) ? owner.id : ""} onChange={(e) => setOwn(e.target.value)} aria-label="Someone else" className="m6-input">
          <option value="">Someone Else…</option>{pool.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      <div className="form-row small">
        <b className="muted">Due</b>
        {chips.map(([l, d], i) => <button type="button" key={l} className={`btn sm${when === d && chips.findIndex((c) => c[1] === when) === i ? " primary" : ""}`} onClick={() => setDue(d)}>{l}</button>)}
        <DateInput key={when} name="due" defaultValue={when} onChange={(iso) => iso && setDue(iso)} />
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {text.trim() ? <>→ <b>{p.title || text}</b> · {owner ? owner.name : <span className="err">pick an owner</span>} · due {formatDate(when)}</> :
          msg || `Tip: type @ and a name to assign, and a day like fri, tomorrow, +3 or 2512 for the due date. Press Enter to add.${autoTask ? " Each action becomes a task on the owner's MyPulse." : ""}`}
      </p>
      {text.trim() && msg && <p className="small muted" style={{ margin: 0 }}>{msg}</p>}
    </form>
  );
}

/** Owner and due date of one action, changed in place. */
export function ActionInline({ actionId, ownerId, due, pool, late }: { actionId: string; ownerId: string | null; due: string | null; pool: Person[]; late: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (x: { ownerId?: string | null; due?: string | null }) => start(async () => { await updateAction({ actionId, ...x }); router.refresh(); });
  return (
    <span className="form-row">
      <select defaultValue={ownerId ?? ""} onChange={(e) => run({ ownerId: e.target.value || null })} disabled={pending} aria-label="Owner" className="m6-input">
        <option value="">Unassigned</option>{pool.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <span style={late ? { color: "var(--r)" } : undefined} title={late ? "Overdue" : undefined}><DateInput name="due" defaultValue={due} onChange={(iso) => { if (iso !== due) run({ due: iso }); }} /></span>
    </span>
  );
}

/** Notes with "Make the selected line an action". */
export function NotesEditor({ defaultValue, editable }: { defaultValue: string; editable: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [hint, setHint] = useState("");
  function lineToAction() {
    const el = ta.current; if (!el) return;
    const v = el.value, pos = el.selectionStart;
    let line = v.slice(el.selectionStart, el.selectionEnd).trim();
    if (!line) { const st = v.lastIndexOf("\n", pos - 1) + 1, en = v.indexOf("\n", pos); line = v.slice(st, en < 0 ? v.length : en).trim(); }
    line = line.replace(/^[-*•[\]x ]+/i, "").trim();
    if (!line) { setHint("Put the cursor on a line of the notes first."); return; }
    setHint("");
    window.dispatchEvent(new CustomEvent("pulse:action-draft", { detail: line }));
    document.getElementById("actions")?.scrollIntoView({ behavior: "smooth" });
  }
  return (
    <>
      <textarea ref={ta} name="notes" className="notes-lined" defaultValue={defaultValue} readOnly={!editable} placeholder="Minutes, decisions, points discussed…" />
      {editable && <div className="form-row"><button className="btn primary">Save Notes</button><button type="button" className="btn" onClick={lineToAction}>↳ Make the Selected Line an Action</button><span className="small muted">{hint}</span></div>}
    </>
  );
}

/** Required / Optional switch for one invitee (one click). */
export function OptionalToggle({ meetingId, userId, optional }: { meetingId: string; userId: string; optional: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className={`btn sm${optional ? "" : " primary"}`} disabled={pending} title="Click to switch Required / Optional"
      onClick={() => start(async () => { await toggleOptional(meetingId, userId); router.refresh(); })}>
      {optional ? "Optional" : "Required"}
    </button>
  );
}
