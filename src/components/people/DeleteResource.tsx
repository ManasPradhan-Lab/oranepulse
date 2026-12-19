"use client";
// Resource page › Delete Resource (Admin only, Manas 19 Dec). Open work first goes to a replacement (only asked when they
// hold some). No active allocation: a plain confirm. Active allocations: they are listed and Admin types the name to remove them.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import "@/styles/m6.css";
import "@/styles/handover.css";
import { ReplacementDialog } from "@/components/handover/ReplacementDialog";
import { replacementCheck } from "@/server/handover/actions";
import { deleteResource, resourceDeleteImpact, type ResourceDeleteImpact } from "@/server/people/deleteResource";

const n = (k: number, one: string, many = one + "s") => `${k} ${k === 1 ? one : many}`;

export function DeleteResource({ resourceId, name }: { resourceId: string; name: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"none" | "replace" | "confirm">("none");
  const [impact, setImpact] = useState<ResourceDeleteImpact | null>(null);
  const [repl, setRepl] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const open = () => start(async () => {
    setErr(null); setTyped(""); setRepl(null);
    const [imp, chk] = await Promise.all([resourceDeleteImpact(resourceId), replacementCheck({ from: { resourceId } })]);
    if (!imp) { setErr("This resource no longer exists."); return; }
    setImpact(imp);
    setStep(chk.open > 0 ? "replace" : "confirm");
  });
  const close = () => { setStep("none"); setErr(null); };
  const active = impact?.active ?? [];
  const needType = active.length > 0;
  const ready = !needType || typed.trim().toLowerCase() === name.trim().toLowerCase();

  return (
    <>
      <button type="button" className="btn sm danger" onClick={open} disabled={busy}>{busy && step === "none" ? "Checking…" : "Delete Resource"}</button>
      {err && step === "none" && <span className="err small"> {err}</span>}
      {step === "replace" && (
        <ReplacementDialog from={{ resourceId }} what="deleted" confirmLabel="Next: Confirm Delete" onCancel={close}
          onConfirm={(id) => { setRepl(id); setStep("confirm"); }} />
      )}
      {step === "confirm" && impact && (
        <div className="cg-overlay" role="dialog" aria-modal="true" aria-label="Delete resource" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          <div className="widget cg-panel" style={{ width: "min(560px, 94vw)" }}>
            <header>Delete {impact.name} Completely?</header>
            {repl && <p className="small" style={{ marginTop: 0 }}><b>First, their open work moves to the replacement you picked.</b> Completed tasks keep {impact.name}&apos;s name.</p>}
            {needType ? (
              <>
                <p className="err" style={{ marginTop: 0 }}>{impact.name} has {n(active.length, "active allocation")}. Deleting removes {active.length === 1 ? "it" : "them"}:</p>
                <table className="ho-table" data-nosort data-noexport>
                  <thead><tr><th>Program</th><th>Allocation</th></tr></thead>
                  <tbody>{active.map((a) => <tr key={a.programId}><td>{a.code} {a.name}</td><td>{a.pct}%</td></tr>)}</tbody>
                </table>
              </>
            ) : <p className="small" style={{ marginTop: 0 }}>{impact.name} has no active allocation{impact.otherAllocations ? ` (${n(impact.otherAllocations, "allocation")} on closed programs or at 0% also go)` : ""}.</p>}
            <ul className="small">
              {impact.login && <li>Their Pulse login {impact.login} is deleted. Records they appear on stay, with the name left blank.</li>}
              {impact.timesheets > 0 && <li>{n(impact.timesheets, "timesheet")} removed</li>}
              {impact.attendanceDays > 0 && <li>{n(impact.attendanceDays, "attendance day")} removed</li>}
              {impact.leaveRequests > 0 && <li>{n(impact.leaveRequests, "leave request")} removed</li>}
              <li>Staffing history goes with the record. The audit log keeps what happened.</li>
            </ul>
            <p className="small">This cannot be undone. To keep the history, mark them Exited instead.</p>
            {needType && <div className="m6-form"><label htmlFor="rd-confirm">Type {name} to confirm</label><input id="rd-confirm" value={typed} onChange={(e) => { setTyped(e.target.value); setErr(null); }} autoFocus autoComplete="off" /></div>}
            {err && <p className="err">{err}</p>}
            <div className="form-row"><span className="grow" />
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button type="button" className="btn danger" disabled={busy || !ready} onClick={() => start(async () => {
                try {
                  const r = await deleteResource({ id: resourceId, removeActiveAllocations: needType, confirmName: typed, replacementResourceId: repl });
                  if (!r.ok) {
                    setErr(r.message);
                    if (r.needReplacement) setStep("replace");
                    else if (r.needAllocationConfirm) setImpact(await resourceDeleteImpact(resourceId));
                    return;
                  }
                  router.push("/resources?ok=" + encodeURIComponent(r.message));
                } catch (e) { setErr(e instanceof Error ? e.message : "Could not delete."); }
              })}>{busy ? "Deleting…" : needType ? "Remove Allocations and Delete" : "Delete Resource"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
