"use client";
// Search-to-link: type a reference or words, pick a task; submits its id under `name`.
import { useEffect, useRef, useState } from "react";

type Hit = { id: string; ref: string | null; title: string; module: string };

export function TaskPicker({ programId, name = "taskId", placeholder = "Search a task by reference or title" }: { programId: string; name?: string; placeholder?: string }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [pick, setPick] = useState<Hit | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (pick || q.trim().length < 2) return;
    timer.current = setTimeout(async () => {
      const r = await fetch(`/api/delivery/tasks?program=${encodeURIComponent(programId)}&q=${encodeURIComponent(q.trim())}`);
      setHits(r.ok ? await r.json() : []);
    }, 200);
  }, [q, pick, programId]);

  return (
    <div className="picker" style={{ flex: 1, minWidth: 240 }}>
      <input
        value={pick ? `${pick.ref ?? ""} ${pick.title}` : q} placeholder={placeholder} aria-label="Task" style={{ width: "100%" }}
        onChange={(e) => { setPick(null); setQ(e.target.value); }} autoComplete="off"
      />
      <input type="hidden" name={name} value={pick?.id ?? ""} />
      {!pick && hits.length > 0 && q.trim().length >= 2 && (
        <ul>
          {hits.map((h) => (
            <li key={h.id}><button type="button" onClick={() => { setPick(h); setHits([]); }}><b>{h.ref}</b> {h.module} · {h.title}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
