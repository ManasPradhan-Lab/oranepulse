"use client";
// "Who is the replacement resource?" (Manas, 19 Dec). Shown before a person is marked Resigned or Exited, set to
// Inactive, or deleted. While they hold open work the pick is required; the dialog shows what moves, per program.
// Completed tasks keep their name. The parent does the save with the picked resource id.
import { useEffect, useState, useTransition } from "react";
import "@/styles/handover.css";
import { replacementCheck, type PopupCheck } from "@/server/handover/actions";

export type Who = { resourceId?: string | null; userId?: string | null };

export function ReplacementDialog({ from, what, confirmLabel, onConfirm, onCancel, busy }: {
  from: Who; /** e.g. "marked Resigned" */ what: string; confirmLabel: string;
  onConfirm: (replacementResourceId: string | null) => void; onCancel: () => void; busy?: boolean;
}) {
  const [pick, setPick] = useState("");
  const [chk, setChk] = useState<PopupCheck | null>(null);
  const [loading, start] = useTransition();
  useEffect(() => {
    start(async () => setChk(await replacementCheck({ from, toResourceId: pick || null })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, from.resourceId, from.userId]);

  const name = chk?.name ?? "This person";
  const first = name.split(" ")[0];
  const toName = chk?.candidates.find((c) => c.id === pick)?.name;
  const required = (chk?.open ?? 0) > 0;
  const ready = !!chk?.ok && (!required || !!pick);
  return (
    <div className="ho-overlay" role="dialog" aria-modal="true" aria-label="Who is the replacement resource?" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <div className="widget ho-dialog">
        <header>Who is the replacement resource?{required && <span className="err"> *</span>}</header>
        {!chk && <p className="muted">Checking {name === "This person" ? "their" : `${first}'s`} open work…</p>}
        {chk && (
          <>
            <p className="small" style={{ marginTop: 0 }}>
              {name} is being {what}.{" "}
              {required ? <>Their open work moves to the person you pick. Completed tasks stay in {first}&apos;s name.</> : <>Nothing open to hand over{chk.completedTasks ? `; their ${chk.completedTasks} completed tasks stay in their name` : ""}. You can still pick someone, or carry on.</>}
            </p>
            <div className="ho-field">
              <label htmlFor="ho-pick">Replacement Resource{required && <span className="err"> *</span>}</label>
              <select id="ho-pick" value={pick} onChange={(e) => setPick(e.target.value)} autoFocus>
                <option value="">{required ? "Pick the replacement…" : "No replacement"}</option>
                {chk.candidates.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            {!chk.ok && chk.message && <p className="err">{chk.message}</p>}
            {chk.groups.length > 0 && (
              <>
                <h4>What moves{toName ? ` to ${toName}` : ""}</h4>
                <table className="ho-table" data-nosort data-noexport>
                  <thead><tr><th>Program</th><th>Open Work</th></tr></thead>
                  <tbody>
                    {chk.groups.map((g) => <tr key={g.label}><td>{g.label}</td><td>{g.line}</td></tr>)}
                    {chk.completedTasks > 0 && <tr><td colSpan={2} className="muted">Stays with {first}: {chk.completedTasks} completed task{chk.completedTasks === 1 ? "" : "s"}</td></tr>}
                  </tbody>
                </table>
                {toName && chk.groups.some((g) => g.line.includes("program role")) && <p className="muted small">{toName} also gets {first}&apos;s role in programs where they are not a member yet.</p>}
              </>
            )}
            {chk.outside.length > 0 && <p className="muted small">Not yours to hand over: {chk.outside.map((o) => `${o.count} in ${o.label}`).join(", ")}. It stays until an Admin or Portfolio Manager hands it over.</p>}
          </>
        )}
        <div className="form-row"><span className="grow" />
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn primary" disabled={!ready || loading || busy} onClick={() => onConfirm(pick || null)}>
            {busy ? "Saving…" : pick ? confirmLabel : required ? "Pick a Replacement" : "Continue Without Handover"}
          </button>
        </div>
        {required && !pick && <p className="muted small" style={{ textAlign: "right", margin: 0 }}>Required: {first} still has open work.</p>}
      </div>
    </div>
  );
}
