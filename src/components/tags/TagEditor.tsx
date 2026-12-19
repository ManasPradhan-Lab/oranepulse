"use client";
// Tags on one task or document: chips (click to see everything with that tag), × to remove, and a box to add.
// Typing offers existing tags (type to filter); Enter or a comma adds; a new word becomes a new tag.
import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { addTags, removeTag } from "@/server/tags/actions";
import { tagHref, TAG_MAX, type TagChip, type TagEntity } from "@/lib/tags";

type Props = { entity: TagEntity; id: string; tags: TagChip[]; options: string[]; canEdit: boolean; label?: boolean };

export function TagEditor(p: Props) {
  const [tags, setTags] = useState(p.tags);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const listId = useId();
  const have = new Set(tags.map((t) => t.label.toLowerCase()));
  const suggestions = p.options.filter((o) => !have.has(o.toLowerCase()));

  function add(value = text) {
    if (!value.trim()) return;
    setErr(null);
    start(async () => {
      const r = await addTags(p.entity, p.id, value);
      setTags(r.tags);
      if (r.error) setErr(r.error); else setText("");
    });
  }
  function remove(t: TagChip) {
    setErr(null);
    start(async () => {
      const r = await removeTag(p.entity, p.id, t.id);
      setTags(r.tags);
      if (r.error) setErr(r.error);
    });
  }

  return (
    <div className="tag-ed">
      {p.label !== false && <span className="small muted">Tags</span>}
      {tags.map((t) => (
        <span key={t.id} className={`tag ${t.active ? "" : "off"}`} title={t.active ? undefined : "Retired in Masters"}>
          <Link href={tagHref(t.label)}>#{t.label}</Link>
          {p.canEdit && <button type="button" onClick={() => remove(t)} disabled={busy} aria-label={`Remove tag ${t.label}`}>×</button>}
        </span>
      ))}
      {!tags.length && !p.canEdit && <span className="small muted">None</span>}
      {p.canEdit && (
        <>
          <input className="tag-in" list={listId} value={text} maxLength={200} placeholder={tags.length ? "Add tag" : "Add a tag"} disabled={busy}
            aria-label="Add a tag" onChange={(e) => {
              const v = e.target.value;
              // Picking a suggestion from the list (not typing it) adds it straight away.
              const kind = (e.nativeEvent as InputEvent).inputType;
              if ((!kind || kind === "insertReplacementText") && p.options.includes(v)) { setText(v); add(v); return; }
              setText(v);
            }}
            onKeyDown={(e) => { if (e.key === "Enter" || (e.key === "," && text.trim())) { e.preventDefault(); add(); } }} />
          <datalist id={listId}>{suggestions.map((o) => <option key={o} value={o} />)}</datalist>
          {text.trim() && <button type="button" className="btn sm" onClick={() => add()} disabled={busy}>Add</button>}
        </>
      )}
      {err && <span className="err small" role="status">{err}</span>}
      {p.canEdit && text.length > TAG_MAX && <span className="small muted">Tags are cut to {TAG_MAX} characters.</span>}
    </div>
  );
}
