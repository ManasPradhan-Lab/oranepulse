"use client";
// Admin › Users right-hand panel (Manas 19 Dec): click a user, edit everything on the right (email too), set or reset the
// password, Active / Inactive, and delete permanently with a confirmation that says what goes blank.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PasswordPanel } from "./ContactsGrid";
import { deleteUser, saveUserProfile, userDeleteImpact } from "@/server/admin/userPanel";
import type { ContactRow } from "@/lib/contacts";
import { ReplacementDialog } from "@/components/handover/ReplacementDialog";

type U = { id: string; name: string; email: string; location: string; phone: string; orgRole: string; title: string; active: boolean; globalAccess: boolean; customerId: string | null; hasPassword: boolean; isSelf: boolean };
type Opt = { value: string; label: string; customer: boolean };
type Impact = Awaited<ReturnType<typeof userDeleteImpact>>;

export function UserPanel({ user, roles, customers, editor, backHref }: { user: U; roles: Opt[]; customers: { id: string; name: string }[]; editor: boolean; backHref: string }) {
  const router = useRouter();
  const [f, setF] = useState(user);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pw, setPw] = useState<"set" | "reset" | null>(null);
  const [del, setDel] = useState<(Impact & { repl: { id: string | null } }) | null>(null);
  /** "Who is the replacement resource?" before Inactive or delete (Manas 19 Dec). */
  const [ask, setAsk] = useState<"inactive" | "delete" | null>(null);
  const [busy, start] = useTransition();
  const cust = roles.find((r) => r.value === user.orgRole)?.customer ?? false;
  const set = <K extends keyof U>(k: K, v: U[K]) => { setF((x) => ({ ...x, [k]: v })); setMsg(null); };
  const dirty = (["name", "email", "location", "phone", "orgRole", "title", "active", "globalAccess", "customerId"] as const).some((k) => f[k] !== user[k]);

  function save(replacementResourceId?: string | null) {
    if (user.active && !f.active && replacementResourceId === undefined) { setAsk("inactive"); return; }
    start(async () => {
      try {
        const r = await saveUserProfile({ id: f.id, name: f.name, email: f.email, location: f.location, phone: f.phone, orgRole: f.orgRole, title: f.title, active: f.active, globalAccess: f.globalAccess, customerId: f.customerId ?? undefined, replacementResourceId });
        setMsg({ ok: r.ok, text: r.message });
        if (r.ok) router.refresh();
      } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." }); }
    });
  }
  const row: ContactRow = { key: `u:${user.id}`, name: user.name, designation: user.title, status: "", email: user.email, phone: user.phone, account: { userId: user.id, role: user.orgRole, active: user.active, hasPassword: user.hasPassword } };

  return (
    <section className="widget up-panel">
      <header>{user.name}{user.globalAccess && <span className="loz prog">Global</span>}{!user.active && <span className="loz">Inactive</span>}</header>
      <form className="m6-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label htmlFor="up-name">Name</label><input id="up-name" value={f.name} onChange={(e) => set("name", e.target.value)} disabled={!editor} />
        <label htmlFor="up-email">Email (User ID)</label><input id="up-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} disabled={!editor} />
        {f.email.trim().toLowerCase() !== user.email && <><span /><span className="muted small">This is their sign-in. They sign in with the new email from now on and are signed out.</span></>}
        <label htmlFor="up-loc">Location</label><input id="up-loc" value={f.location} onChange={(e) => set("location", e.target.value)} disabled={!editor} placeholder="City / Office" />
        <label htmlFor="up-phone">Phone</label><input id="up-phone" type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} disabled={!editor} placeholder="+91 98765 43210" />
        <label htmlFor="up-role">Org Role</label>
        <select id="up-role" value={f.orgRole} onChange={(e) => set("orgRole", e.target.value)} disabled={!editor}>{roles.filter((r) => r.customer === cust).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
        {cust && <><label htmlFor="up-cust">Customer</label><select id="up-cust" value={f.customerId ?? ""} onChange={(e) => set("customerId", e.target.value)} disabled={!editor}>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></>}
        <label htmlFor="up-title">Title</label><input id="up-title" value={f.title} onChange={(e) => set("title", e.target.value)} disabled={!editor} />
        <label>Status</label>
        <div className="form-row">
          <label className="small"><input type="radio" name="up-active" checked={f.active} onChange={() => set("active", true)} disabled={!editor} /> Active</label>
          <label className="small"><input type="radio" name="up-active" checked={!f.active} onChange={() => set("active", false)} disabled={!editor || user.isSelf} /> Inactive (cannot sign in; signed out everywhere)</label>
        </div>
        {!cust && <>
          <label>Access</label>
          <label className="small"><input type="checkbox" checked={f.globalAccess} onChange={(e) => set("globalAccess", e.target.checked)} disabled={!editor} /> <b>Global User</b>: opens every program across Pulse as {roles.find((r) => r.value === f.orgRole)?.label}, without adding them to each one. Money stays with the role.</label>
        </>}
        <span />
        {editor && <div className="form-row"><button className="btn primary" disabled={busy || !dirty}>{busy ? "Saving…" : "Save User"}</button>{dirty && <button type="button" className="btn" onClick={() => { setF(user); setMsg(null); }}>Undo</button>}</div>}
      </form>
      {msg && <p className={msg.ok ? "ok small" : "err"}>{msg.text}</p>}

      {editor && (
        <>
          <h4>Password</h4>
          <div className="form-row">
            {user.hasPassword ? <span className="loz done">Set</span> : <span className="loz risk">Not Set</span>}
            <button type="button" className="btn sm" onClick={() => setPw("set")}>Set Password</button>
            {!user.isSelf && <button type="button" className="btn sm" onClick={() => setPw("reset")}>Reset Password</button>}
            <span className="muted small">Passwords are never shown.</span>
          </div>
          {pw && <PasswordPanel row={row} mode={pw} roles={roles} unsavedEmail={false} onClose={(m) => { setPw(null); if (m) { setMsg(m); router.refresh(); } }} />}
        </>
      )}
      {editor && !user.isSelf && (
        <div className="up-danger">
          <button type="button" className="btn sm danger" disabled={busy} onClick={() => setAsk("delete")}>Delete User Permanently</button>
        </div>
      )}
      {ask && (
        <ReplacementDialog from={{ userId: user.id }} what={ask === "delete" ? "deleted" : "set to Inactive"} confirmLabel={ask === "delete" ? "Next: Confirm Delete" : "Hand Over and Save"}
          busy={busy} onCancel={() => setAsk(null)}
          onConfirm={(id) => {
            const mode = ask;
            setAsk(null);
            if (mode === "inactive") save(id);
            else start(async () => setDel({ ...(await userDeleteImpact(user.id)), repl: { id } }));
          }} />
      )}
      {del && <DeleteDialog user={user} impact={del} backHref={backHref} onClose={() => setDel(null)} />}
    </section>
  );
}

function DeleteDialog({ user, impact, backHref, onClose }: { user: U; impact: Impact & { repl: { id: string | null } }; backHref: string; onClose: () => void }) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const tasks = impact.tasksOwned + impact.tasksCoOwned + impact.taskAssignments;
  const assigned = impact.programs.length > 0 || tasks > 0 || impact.otherReferences > 0;
  return (
    <div className="cg-overlay" role="dialog" aria-modal="true" aria-label="Delete user" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="widget cg-panel" style={{ width: "min(560px, 94vw)" }}>
        <header>Delete {user.name} Permanently?</header>
        {impact.repl.id && <p className="small" style={{ marginTop: 0 }}><b>First, their open work moves to the replacement you picked.</b> Completed tasks keep {user.name}&apos;s name. The counts below are from before the handover.</p>}
        {assigned ? (
          <>
            <p className="err" style={{ marginTop: 0 }}>{user.name} is assigned to {impact.programs.length ? `${impact.programs.join(", ")}` : "records in Pulse"}. Their records stay, but every place that names them goes blank:</p>
            <ul className="small">
              {impact.programs.length > 0 && <li>Program roles removed: {impact.programs.join(", ")}</li>}
              {impact.tasksOwned > 0 && <li>{impact.tasksOwned} task{impact.tasksOwned === 1 ? "" : "s"} lose their Owner (left blank)</li>}
              {impact.tasksCoOwned > 0 && <li>{impact.tasksCoOwned} task{impact.tasksCoOwned === 1 ? "" : "s"} lose their Co-owner</li>}
              {impact.taskAssignments > 0 && <li>Removed as assignee from {impact.taskAssignments} task{impact.taskAssignments === 1 ? "" : "s"}</li>}
              {impact.resource && <li>Resource record &quot;{impact.resource}&quot; stays, with no login</li>}
              {impact.otherReferences > 0 && <li>{impact.otherReferences} other record{impact.otherReferences === 1 ? "" : "s"} (meetings, tickets, approvals, documents) keep their content with the name blank</li>}
            </ul>
          </>
        ) : <p className="small">{user.name} is not assigned to any program or task.</p>}
        <p className="small">Their sign-in, personal vault, notes and inbox are removed. The audit log keeps what they did. This cannot be undone. If you only want to stop them signing in, set them to Inactive instead.</p>
        <div className="m6-form"><label htmlFor="del-confirm">Type {user.email}</label><input id="del-confirm" value={typed} onChange={(e) => { setTyped(e.target.value); setErr(null); }} autoFocus autoComplete="off" /></div>
        {err && <p className="err">{err}</p>}
        <div className="form-row"><span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn danger" disabled={busy || typed.trim().toLowerCase() !== user.email} onClick={() => start(async () => {
            try {
              const r = await deleteUser({ id: user.id, confirmEmail: typed, replacementResourceId: impact.repl.id });
              if (!r.ok) { setErr(r.message); return; }
              router.push(backHref + "&deleted=" + encodeURIComponent(user.name));
            } catch (e) { setErr(e instanceof Error ? e.message : "Could not delete."); }
          })}>{busy ? "Deleting…" : "Delete Permanently"}</button>
        </div>
      </div>
    </div>
  );
}
