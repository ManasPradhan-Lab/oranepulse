"use client";
// Resources › bulk update bar (Manas, 19 Dec). Rows carry <input class="bulk-pick" value=id>; the header box selects all
// shown. Choose any fields (others stay "No change"), Preview shows what happens to each person, Apply confirms.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applyBulk, previewBulk, type BulkPreview } from "@/server/people/bulk";
import type { BulkSet } from "@/lib/bulk";

const KEEP = "__keep";
type Opts = {
  designation: string[]; resourceType: string[]; location: string[]; contractorCompany: string[]; projectRole: string[];
  managers: { id: string; name: string }[]; statuses: { value: string; label: string }[];
  programs: { id: string; label: string; modules: { id: string; code: string }[] }[];
  canManager: boolean; canStatus: boolean;
  /** People with an active login who can take over work (Resigned / Exited asks for one). */
  replacements: { id: string; label: string }[];
};

const picks = () => [...document.querySelectorAll<HTMLInputElement>("input.bulk-pick")];

export function BulkSelectAll() {
  return (
    <input type="checkbox" aria-label="Select all shown" title="Select all shown"
      onChange={(e) => { picks().forEach((c) => { c.checked = e.target.checked; }); document.dispatchEvent(new Event("bulk-change")); }} />
  );
}

export function BulkBar({ o }: { o: Opts }) {
  const router = useRouter();
  const [ids, setIds] = useState<string[]>([]);
  const [f, setF] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const read = () => setIds(picks().filter((c) => c.checked).map((c) => c.value));
    const onChange = (e: Event) => { if ((e.target as HTMLElement)?.classList?.contains("bulk-pick") || e.type === "bulk-change") { read(); setPreview(null); } };
    document.addEventListener("change", onChange);
    document.addEventListener("bulk-change", onChange);
    return () => { document.removeEventListener("change", onChange); document.removeEventListener("bulk-change", onChange); };
  }, []);

  const v = (k: string) => f[k] ?? KEEP;
  const set = (k: string, val: string) => { setF((x) => ({ ...x, [k]: val })); setPreview(null); };
  const prog = o.programs.find((p) => p.id === v("programId"));
  const leaving = v("status") === "RESIGNED" || v("status") === "EXITED";

  function build(): BulkSet {
    const s: BulkSet = {};
    const txt = (k: "designation" | "resourceType" | "location" | "contractorCompany" | "managerId") => { if (v(k) !== KEEP) s[k] = v(k) || null; };
    txt("designation"); txt("resourceType"); txt("contractorCompany"); txt("location"); txt("managerId");
    if (v("status") !== KEEP) s.status = v("status");
    if (leaving && v("replacementId") !== KEEP && v("replacementId")) s.replacementId = v("replacementId");
    if (v("attendance") !== KEEP) s.attendanceApplicable = v("attendance") === "yes";
    if (prog) {
      s.alloc = { programId: prog.id };
      if (v("moduleId") !== KEEP) s.alloc.moduleId = v("moduleId") || null;
      if (v("pct") !== KEEP && v("pct") !== "") s.alloc.pct = Number(v("pct"));
      if (v("projectRole") !== KEEP) s.alloc.projectRole = v("projectRole") || null;
    }
    return s;
  }
  const any = Object.keys(build()).length > 0;

  function doPreview() {
    setMsg(null);
    start(async () => { const p = await previewBulk(ids, build()); setPreview(p); if (!p.ok) setMsg({ ok: false, text: p.message ?? "Could not preview." }); });
  }
  function doApply() {
    start(async () => {
      const r = await applyBulk(ids, build());
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) { setPreview(null); setF({}); picks().forEach((c) => { c.checked = false; }); setIds([]); router.refresh(); }
    });
  }

  if (!ids.length && !msg) return null;
  const sel = (k: string, label: string, opts: { value: string; label: string }[], blank?: string) => (
    <label>{label}
      <select value={v(k)} onChange={(e) => set(k, e.target.value)}>
        <option value={KEEP}>No change</option>
        {blank !== undefined && <option value="">{blank}</option>}
        {opts.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
      </select>
    </label>
  );
  const L = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
  const changing = preview?.plans.filter((p) => !p.error && p.changes.length) ?? [];
  const refused = preview?.plans.filter((p) => p.error) ?? [];
  const same = preview?.plans.filter((p) => !p.error && !p.changes.length) ?? [];

  return (
    <section className="widget bulk-bar" aria-label="Bulk update">
      <header>{ids.length ? `${ids.length} selected · Bulk Update` : "Bulk Update"}
        <span className="wright">{ids.length > 0 && <button type="button" className="btn sm" onClick={() => { picks().forEach((c) => { c.checked = false; }); setIds([]); setPreview(null); }}>Clear Selection</button>}</span></header>
      {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
      {ids.length > 0 && (
        <>
          <div className="bulk-grid">
            {sel("designation", "Designation", L(o.designation), "Clear")}
            {sel("resourceType", "Type", L(o.resourceType), "Clear")}
            {(v("resourceType") === "Contractor") && sel("contractorCompany", "Contractor Company", L(o.contractorCompany))}
            {sel("location", "Location", L(o.location), "Clear")}
            {o.canManager && sel("managerId", "People Manager", o.managers.map((m) => ({ value: m.id, label: m.name })), "No People Manager")}
            {o.canStatus && sel("status", "Status", o.statuses)}
            {o.canStatus && leaving && (
              <label>Replacement Resource <span className="err">*</span>
                <select value={v("replacementId") === KEEP ? "" : v("replacementId")} onChange={(e) => set("replacementId", e.target.value)}>
                  <option value="">Who is the replacement?</option>
                  {o.replacements.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                <span className="muted small">Their open tasks and roles move to this person; completed tasks keep their name.</span>
              </label>
            )}
            {sel("attendance", "Attendance Applicable", [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }])}
          </div>
          {o.programs.length > 0 && (
            <>
              <h3>Allocation</h3>
              <div className="bulk-grid">
                {sel("programId", "Program", o.programs.map((p) => ({ value: p.id, label: p.label })))}
                {prog && sel("moduleId", "Module", prog.modules.map((m) => ({ value: m.id, label: m.code })), "No Module")}
                {prog && <label>Allocation %<input type="number" min={0} max={100} step={5} value={v("pct") === KEEP ? "" : v("pct")} placeholder="No change" onChange={(e) => set("pct", e.target.value === "" ? KEEP : e.target.value)} /></label>}
                {prog && sel("projectRole", "Project Role", L(o.projectRole), "Clear")}
              </div>
              {prog && <p className="muted small">People not yet in {prog.label} need an Allocation %. Nobody goes over 100% in total; anyone who would is skipped.</p>}
            </>
          )}
          <div className="form-row rp-actions">
            <button type="button" className="btn" disabled={!any || pending} onClick={doPreview}>{pending && !preview ? "Checking…" : "Preview"}</button>
            {preview?.ok && <button type="button" className="btn primary" disabled={!changing.length || pending} onClick={doApply}>{pending ? "Applying…" : `Apply to ${changing.length} ${changing.length === 1 ? "Person" : "People"}`}</button>}
            {!any && <span className="muted small">Pick at least one field to change.</span>}
          </div>
          {preview?.ok && (
            <div className="bulk-preview">
              <p className="small"><b>{changing.length}</b> will change · <b>{refused.length}</b> skipped · <b>{same.length}</b> already as asked. Nothing is saved until you press Apply.</p>
              <table>
                <thead><tr><th>Person</th><th>What Changes</th></tr></thead>
                <tbody>
                  {[...changing, ...refused, ...same].map((p) => (
                    <tr key={p.id} className={p.error ? "bulk-skip" : ""}>
                      <td>{p.name}</td>
                      <td className="small">{p.error ? <span className="err">Skipped: {p.error}</span> : p.changes.length ? p.changes.map((c) => `${c.field}: ${c.from} → ${c.to}`).join(" · ") : <span className="muted">No change</span>}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
