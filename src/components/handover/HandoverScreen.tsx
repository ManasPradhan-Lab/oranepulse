"use client";
// Responsibility Handover screen: From, To, Scope and Reason; Preview lists every item that moves, grouped by program,
// each with a tick box (untick to leave it where it is); Hand Over moves the ticked ones. Nothing moves before that.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewHandover, runHandover, type ScreenPreview } from "@/server/handover/actions";
import { countLine, KIND_LABEL } from "@/lib/handover";

type Opt = { id: string; label: string };

export function HandoverScreen({ people, candidates, programs, allPrograms, startFrom, startProgram }: {
  people: Opt[]; candidates: Opt[]; programs: Opt[]; allPrograms: boolean; startFrom: string; startProgram: string;
}) {
  const router = useRouter();
  const [from, setFrom] = useState(startFrom);
  const [to, setTo] = useState("");
  const [prog, setProg] = useState(startProgram);
  const [reason, setReason] = useState("");
  const [pv, setPv] = useState<ScreenPreview | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const reset = () => { setPv(null); setOff(new Set()); setMsg(null); };
  const key = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;

  const groups = useMemo(() => {
    const g = new Map<string, NonNullable<ScreenPreview["items"]>>();
    for (const i of pv?.items ?? []) g.set(i.programId ?? "", [...(g.get(i.programId ?? "") ?? []), i]);
    return [...g];
  }, [pv]);
  const chosen = (pv?.items ?? []).filter((i) => !off.has(key(i)));

  function preview() {
    setMsg(null);
    start(async () => {
      const p = await previewHandover({ from: { resourceId: from }, toResourceId: to, programId: prog || null });
      setPv(p); setOff(new Set());
      if (!p.ok) setMsg({ ok: false, text: p.message ?? "Could not preview." });
    });
  }
  function apply() {
    start(async () => {
      const r = await runHandover({ from: { resourceId: from }, toResourceId: to, programId: prog || null, exclude: [...off], reason });
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) { setPv(null); setOff(new Set()); router.refresh(); }
    });
  }
  const toggle = (k: string) => setOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleGroup = (ks: string[], on: boolean) => setOff((s) => { const n = new Set(s); ks.forEach((k) => (on ? n.delete(k) : n.add(k))); return n; });

  return (
    <section className="widget">
      <div className="ho-pick">
        <label>From (Handing Over)
          <select value={from} onChange={(e) => { setFrom(e.target.value); reset(); }}><option value="">Pick a person…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        </label>
        <label>To (Taking Over)
          <select value={to} onChange={(e) => { setTo(e.target.value); reset(); }}><option value="">Pick the replacement…</option>{candidates.filter((c) => c.id !== from).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        </label>
        <label>Scope
          <select value={prog} onChange={(e) => { setProg(e.target.value); reset(); }}>
            {allPrograms && <option value="">All Programs</option>}
            {programs.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label>Reason (optional)
          <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Moved to the AMS team" />
        </label>
      </div>
      <div className="form-row rp-actions">
        <button type="button" className="btn" disabled={!from || !to || busy} onClick={preview}>{busy && !pv ? "Checking…" : "Preview"}</button>
        {pv?.ok && <button type="button" className="btn primary" disabled={!chosen.length || busy} onClick={apply}>{busy ? "Handing Over…" : `Hand Over ${chosen.length} Item${chosen.length === 1 ? "" : "s"}`}</button>}
        {pv?.ok && <span className="muted small">Nothing moves until you press Hand Over. Untick anything that should stay.</span>}
      </div>
      {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
      {pv?.ok && (
        <>
          <p className="small"><b>{pv.from}</b> → <b>{pv.to}</b>: {countLine(chosen) || "nothing ticked"}.</p>
          {!pv.items.length && <p className="muted">{pv.from} has nothing open to hand over in this scope.</p>}
          {pv.items.length > 0 && (
            <div className="ho-list">
              <table data-nosort>
                <thead><tr><th style={{ width: 28 }}></th><th>Item</th><th>{pv.from?.split(" ")[0]}&apos;s Part</th><th>Status</th></tr></thead>
                <tbody>
                  {groups.map(([pid, xs]) => {
                    const ks = xs.map(key);
                    const allOn = ks.every((k) => !off.has(k));
                    return [
                      <tr key={`g${pid}`} className="ho-grp"><td><input type="checkbox" aria-label="Tick all in this program" checked={allOn} onChange={(e) => toggleGroup(ks, e.target.checked)} /></td>
                        <td colSpan={3}>{pid ? pv.programs[pid] ?? pid : "Across Pulse"} · {countLine(xs)}</td></tr>,
                      ...xs.map((i) => (
                        <tr key={key(i)} className={off.has(key(i)) ? "ho-off" : ""}>
                          <td><input type="checkbox" aria-label={`Hand over ${i.label}`} checked={!off.has(key(i))} onChange={() => toggle(key(i))} /></td>
                          <td><span className="muted small">{KIND_LABEL[i.kind][0].replace(/^\w/, (c) => c.toUpperCase())}</span> {i.label}</td>
                          <td>{i.parts.join(", ")}</td>
                          <td>{i.kind === "ROLE" ? "Added" : i.status ?? ""}</td>
                        </tr>
                      )),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">
            Not moved: {pv.completedTasks} completed task{pv.completedTasks === 1 ? "" : "s"} stay in {pv.from}&apos;s name.
            {pv.outside.length > 0 && <> Outside your programs (stays): {pv.outside.map((o) => `${o.count} in ${o.label}`).join(", ")}.</>}
            {" "}Every move is written to each program&apos;s Project Log and to both people&apos;s History.
          </p>
        </>
      )}
    </section>
  );
}
