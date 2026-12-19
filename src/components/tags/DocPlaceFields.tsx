"use client";
// Optional Stream, Module and Milestone of a document (Manas 19 Dec). Picking a stream narrows the modules; picking a
// module sets its stream. All three are optional.
import { useState } from "react";

type Props = {
  streams: { id: string; name: string }[];
  modules: { id: string; code: string; name: string; streamId: string }[];
  milestones: { id: string; code: string; name: string }[];
  streamId?: string | null; moduleId?: string | null; milestoneId?: string | null;
  /** Show field labels (Details form) instead of placeholder options (Upload form). */
  labels?: boolean;
};

export function DocPlaceFields(p: Props) {
  const [stream, setStream] = useState(p.streamId ?? "");
  const [mod, setMod] = useState(p.moduleId ?? "");
  const mods = stream ? p.modules.filter((m) => m.streamId === stream) : p.modules;
  const wrap = (label: string, el: React.ReactNode) => (p.labels ? <label className="fld">{label}{el}</label> : el);

  return (
    <>
      {wrap("Stream", (
        <select name="streamId" value={stream} aria-label="Stream" onChange={(e) => {
          setStream(e.target.value);
          if (mod && e.target.value && p.modules.find((m) => m.id === mod)?.streamId !== e.target.value) setMod("");
        }}>
          <option value="">{p.labels ? "–" : "Stream (optional)"}</option>
          {p.streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ))}
      {wrap("Module", (
        <select name="moduleId" value={mod} aria-label="Module" onChange={(e) => {
          setMod(e.target.value);
          const m = p.modules.find((x) => x.id === e.target.value);
          if (m) setStream(m.streamId);
        }}>
          <option value="">{p.labels ? "–" : "Module (optional)"}</option>
          {mods.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
        </select>
      ))}
      {wrap("Milestone", (
        <select name="milestoneId" defaultValue={p.milestoneId ?? ""} aria-label="Milestone">
          <option value="">{p.labels ? "–" : "Milestone (optional)"}</option>
          {p.milestones.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
        </select>
      ))}
    </>
  );
}
