"use client";
// Admin › Resource Contacts: an Excel-like grid to edit email and phone, and set or reset passwords. Admin only (checked on the server too).
import { useMemo, useState, useTransition } from "react";
import { cleanEmail, cleanPhone, emailProblem, generatePassword, phoneProblem, type ContactRow } from "@/lib/contacts";
import { adminPasswordProblem } from "@/lib/contacts";
import { noEmailCls, NO_EMAIL_TITLE } from "@/lib/people";
import { saveContacts, sendPasswordReset, setPassword } from "@/server/admin/contacts";

type Field = "email" | "phone";
type Filter = "all" | "noEmail" | "noPhone" | "noPassword" | "noAccount" | "changed";
const FILTERS: [Filter, string][] = [["all", "All"], ["noEmail", "Missing Email"], ["noPhone", "Missing Phone"], ["noPassword", "No Password"], ["noAccount", "No Pulse Account"], ["changed", "Unsaved"]];
const rand = (n: number) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };

export function ContactsGrid({ rows, roles, selfUserId }: { rows: ContactRow[]; roles: { value: string; label: string; customer: boolean }[]; selfUserId: string }) {
  const [edits, setEdits] = useState<Record<string, Partial<Record<Field, string>>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pw, setPw] = useState<{ row: ContactRow; mode: "set" | "reset" } | null>(null);
  const [busy, start] = useTransition();

  const val = (r: ContactRow, f: Field) => edits[r.key]?.[f] ?? r[f];
  const isDirty = (r: ContactRow, f: Field) => edits[r.key]?.[f] !== undefined && edits[r.key]![f] !== r[f];
  const dirtyKeys = rows.filter((r) => isDirty(r, "email") || isDirty(r, "phone")).map((r) => r.key);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      const e = edits[r.key];
      const email = e?.email ?? r.email, phone = e?.phone ?? r.phone;
      if (s && ![r.name, r.designation, email, phone, r.account?.role ?? ""].some((x) => x.toLowerCase().includes(s))) return false;
      switch (filter) {
        case "noEmail": return !email;
        case "noPhone": return !phone && r.key.startsWith("r:");
        case "noPassword": return !!r.account && !r.account.hasPassword;
        case "noAccount": return !r.account;
        case "changed": return (e?.email !== undefined && e.email !== r.email) || (e?.phone !== undefined && e.phone !== r.phone);
        default: return true;
      }
    });
  }, [rows, edits, q, filter]);

  function setCell(key: string, f: Field, v: string) {
    setEdits((x) => ({ ...x, [key]: { ...x[key], [f]: v } }));
    setErrors((x) => { const n = { ...x }; delete n[`${key}|${f}`]; return n; });
  }
  function check(r: ContactRow, f: Field) {
    const v = val(r, f);
    const p = f === "email" ? emailProblem(cleanEmail(v), !!r.account) : phoneProblem(cleanPhone(v));
    setErrors((x) => { const n = { ...x }; if (p) n[`${r.key}|${f}`] = p; else delete n[`${r.key}|${f}`]; return n; });
  }
  /** Paste several lines (a column copied from Excel) fills down from this cell, like a spreadsheet. */
  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, i: number, f: Field) {
    const lines = e.clipboardData.getData("text").replace(/\r/g, "").split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (lines.length < 2) return;
    e.preventDefault();
    lines.forEach((line, k) => { const r = shown[i + k]; if (r && !(f === "phone" && !r.key.startsWith("r:"))) setCell(r.key, f, line.split("\t")[0].trim()); });
  }
  /** Enter / arrow keys move between cells like a spreadsheet; Escape undoes the cell. */
  function onKey(e: React.KeyboardEvent<HTMLInputElement>, i: number, f: Field, r: ContactRow) {
    const move = (di: number, col: Field = f) => { e.preventDefault(); document.getElementById(`cg-${i + di}-${col}`)?.focus(); };
    if (e.key === "Enter" || e.key === "ArrowDown") move(e.shiftKey && e.key === "Enter" ? -1 : 1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Escape") setCell(r.key, f, r[f]);
  }

  function save() {
    const list = rows.filter((r) => dirtyKeys.includes(r.key)).map((r) => ({ key: r.key, email: val(r, "email"), phone: val(r, "phone") }));
    if (!list.length) return;
    start(async () => {
      try {
        const res = await saveContacts(list);
        const errs: Record<string, string> = {};
        for (const er of res.errors) errs[`${er.key}|${er.field}`] = er.message;
        setErrors(errs);
        const bad = new Set(res.errors.map((er) => er.key));
        setEdits((x) => Object.fromEntries(Object.entries(x).filter(([k]) => bad.has(k))));
        setMsg({ ok: !res.errors.length, text: `Saved ${res.saved} ${res.saved === 1 ? "person" : "people"}.${res.errors.length ? ` ${res.errors.length} need a fix (marked in red).` : ""}` });
      } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." }); }
    });
  }

  return (
    <section className="widget">
      <header>Resource Contacts ({shown.length} of {rows.length})
        <span className="wright">
          {dirtyKeys.length > 0 && <button className="btn" disabled={busy} onClick={() => { setEdits({}); setErrors({}); }}>Discard</button>}
          <button className="btn primary" disabled={busy || !dirtyKeys.length} onClick={save}>{busy ? "Saving…" : `Save Changes${dirtyKeys.length ? ` (${dirtyKeys.length})` : ""}`}</button>
        </span>
      </header>
      <div className="form-row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <input data-screen-search className="m6-input" placeholder="Search Name, Email, Phone or Role" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
        {FILTERS.map(([k, l]) => <button key={k} type="button" className={`btn sm${filter === k ? " primary" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <p className="muted small">Type in a cell, then Save Changes. Enter or the arrow keys move down; Escape undoes a cell; pasting a column from Excel fills down. The email of someone with a Pulse account is also their sign-in email. Passwords are never shown: you can only set a new one or send a reset code. Every change is written to the Audit Log.</p>
      {msg && <p className={msg.ok ? "ok small" : "err"}>{msg.text}</p>}
      <table className="cg-table">
        <thead><tr><th>Name</th><th>Designation</th><th style={{ minWidth: 240 }}>Email</th><th style={{ minWidth: 160 }}>Phone</th><th>Pulse Account</th><th>Password</th><th /></tr></thead>
        <tbody>{shown.map((r, i) => (
          <tr key={r.key}>
            <td className={noEmailCls(val(r, "email"))} title={val(r, "email") ? undefined : NO_EMAIL_TITLE}><b>{r.name}</b>{r.status && r.status !== "ACTIVE" && <> <span className="loz">{r.status.replace("_", " ")}</span></>}</td>
            <td className="small">{r.designation || "–"}</td>
            {(["email", "phone"] as const).map((f) => {
              const err = errors[`${r.key}|${f}`];
              const noPhone = f === "phone" && !r.key.startsWith("r:");
              return (
                <td key={f} className={`cg-cell${isDirty(r, f) ? " dirty" : ""}${err ? " bad" : ""}`} title={err ?? (noPhone ? "No resource record, so no phone. Add them in People › Resources." : "")}>
                  {noPhone ? <span className="muted small">–</span> : (
                    <input id={`cg-${i}-${f}`} aria-label={`${r.name} ${f}`} type={f === "email" ? "email" : "tel"} value={val(r, f)} spellCheck={false}
                      onChange={(e) => setCell(r.key, f, e.target.value)} onBlur={() => check(r, f)} onKeyDown={(e) => onKey(e, i, f, r)} onPaste={(e) => onPaste(e, i, f)} />
                  )}
                  {err && <div className="cg-err">{err}</div>}
                </td>
              );
            })}
            <td className="small">{r.account ? <>{roles.find((x) => x.value === r.account!.role)?.label ?? r.account.role}{!r.account.active && <> <span className="loz">Disabled</span></>}</> : <span className="muted">None</span>}</td>
            <td>{r.account ? (r.account.hasPassword ? <span className="loz done">Set</span> : <span className="loz risk">Not Set</span>) : <span className="muted small">–</span>}</td>
            <td style={{ whiteSpace: "nowrap" }}>
              <button type="button" className="btn sm" onClick={() => setPw({ row: r, mode: "set" })}>{r.account ? "Set Password" : "Create Login"}</button>{" "}
              {r.account && r.account.userId !== selfUserId && <button type="button" className="btn sm" onClick={() => setPw({ row: r, mode: "reset" })}>Reset</button>}
            </td>
          </tr>))}
          {!shown.length && <tr><td colSpan={7} className="muted">Nobody matches.</td></tr>}
        </tbody>
      </table>
      {pw && <PasswordPanel key={pw.row.key + pw.mode} row={pw.row} mode={pw.mode} roles={roles} unsavedEmail={isDirty(pw.row, "email")} onClose={(m) => { setPw(null); if (m) setMsg(m); }} />}
    </section>
  );
}

export function PasswordPanel({ row, mode, roles, unsavedEmail, onClose }: { row: ContactRow; mode: "set" | "reset"; roles: { value: string; label: string; customer: boolean }[]; unsavedEmail: boolean; onClose: (m?: { ok: boolean; text: string }) => void }) {
  const [password, setPassword_] = useState("");
  const [show, setShow] = useState(false);
  const [role, setRole] = useState("ENGINEER");
  const [notify, setNotify] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const problem = password ? adminPasswordProblem(password) : null;

  function submit() {
    start(async () => {
      try {
        const r = mode === "set" ? await setPassword({ key: row.key, password, role: row.account ? undefined : role, notify }) : await sendPasswordReset({ key: row.key });
        if (!r.ok) { setErr(r.message); return; }
        if (mode === "set" && password) setDone(r.message); else onClose({ ok: true, text: r.message });
      } catch (e) { setErr(e instanceof Error ? e.message : "Could not do that."); }
    });
  }

  return (
    <div className="cg-overlay" role="dialog" aria-modal="true" aria-label={mode === "set" ? "Set password" : "Reset password"} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="widget cg-panel">
        <header>{mode === "set" ? (row.account ? `Set Password · ${row.name}` : `Create Login · ${row.name}`) : `Reset Password · ${row.name}`}</header>
        {done ? (
          <>
            <p className="ok small">{done}</p>
            <p className="small">Password for <b>{row.email}</b>: <code className="cg-pw">{password}</code> <button type="button" className="btn sm" onClick={() => navigator.clipboard?.writeText(password)}>Copy</button></p>
            <p className="muted small">Share it with them directly (not by the same email). They can change it any time with Forgot Password?.</p>
            <div className="form-row"><span className="grow" /><button type="button" className="btn primary" autoFocus onClick={() => onClose({ ok: true, text: done })}>Done</button></div>
          </>
        ) : mode === "reset" ? (
          <>
            <p className="small">This removes {row.name}&apos;s current password, signs them out on every device, and emails <b>{row.email}</b> a code to choose a new one.</p>
            {err && <p className="err">{err}</p>}
            <div className="form-row"><span className="grow" /><button type="button" className="btn" onClick={() => onClose()}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={submit}>{busy ? "Sending…" : "Reset and Email Code"}</button></div>
          </>
        ) : (
          <>
            {unsavedEmail && <p className="err">Save the email change first: the password goes with the saved email.</p>}
            {!row.account && <p className="small">{row.name} has no Pulse account. This creates one that signs in with <b>{row.email || "(no email yet)"}</b>.</p>}
            <div className="m6-form">
              {!row.account && <><label>Org Role</label><select value={role} onChange={(e) => setRole(e.target.value)}>{roles.filter((x) => !x.customer).map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></>}
              <label>New Password</label>
              <div className="form-row">
                <input type={show ? "text" : "password"} value={password} onChange={(e) => { setPassword_(e.target.value); setErr(null); }} autoComplete="new-password" autoFocus className="m6-input" style={{ minWidth: 220 }} />
                <button type="button" className="btn sm" onClick={() => setShow((s) => !s)}>{show ? "Hide" : "Show"}</button>
                <button type="button" className="btn sm" onClick={() => { setPassword_(generatePassword(rand)); setShow(true); }}>Generate</button>
              </div>
              <span />{<span className={problem ? "err small" : "muted small"}>{problem ?? "At least 10 characters, with a number and a symbol."}</span>}
              <label>Tell Them</label><label className="small"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email them that {row.account ? "their password changed" : "their account is ready"} (the password is never emailed)</label>
            </div>
            {row.account && <p className="muted small">They are signed out on every device and use the new password from now on.</p>}
            {err && <p className="err">{err}</p>}
            <div className="form-row"><span className="grow" /><button type="button" className="btn" onClick={() => onClose()}>Cancel</button><button type="button" className="btn primary" disabled={busy || !password || !!problem || unsavedEmail} onClick={submit}>{busy ? "Saving…" : row.account ? "Set Password" : "Create Login"}</button></div>
          </>
        )}
      </div>
    </div>
  );
}
