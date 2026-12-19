"use client";
// Admin › Users: resources that have no login yet because they have no email (Manas 19 Dec: every resource is a user).
// Type or paste the emails (a column from Excel fills down) and Save: each becomes an OTP sign-in account, linked to the resource.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveContacts } from "@/server/admin/contacts";
import { noEmailCls, NO_EMAIL_TITLE } from "@/lib/people";
import { matchUsersAndResources } from "@/server/admin/userPanel";

type Row = { id: string; name: string; designation: string; phone: string; email: string };

export function MissingLogins({ rows, users, resources, seats }: { rows: Row[]; users: number; resources: number; seats: number }) {
  const router = useRouter();
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState(rows.length > 0 && rows.length <= 20);
  const [busy, start] = useTransition();
  const typed = rows.filter((r) => (emails[r.id] ?? "").trim());

  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, i: number) {
    const lines = e.clipboardData.getData("text").replace(/\r/g, "").split("\n").filter((l, n, a) => l !== "" || n < a.length - 1);
    if (lines.length < 2) return;
    e.preventDefault();
    setEmails((x) => { const n = { ...x }; lines.forEach((l, k) => { const r = rows[i + k]; if (r) n[r.id] = l.split("\t")[0].trim(); }); return n; });
  }
  function save() {
    start(async () => {
      try {
        const res = await saveContacts(typed.map((r) => ({ key: `r:${r.id}`, email: emails[r.id], phone: r.phone })));
        const e: Record<string, string> = {};
        for (const x of res.errors) e[x.key.slice(2)] = x.message;
        setErrs(e);
        setEmails((x) => Object.fromEntries(Object.entries(x).filter(([k]) => e[k])));
        setMsg({ ok: !res.errors.length, text: `${res.saved} login${res.saved === 1 ? "" : "s"} created.${res.errors.length ? ` ${res.errors.length} need a fix.` : ""} They sign in with an email code.` });
        router.refresh();
      } catch (er) { setMsg({ ok: false, text: er instanceof Error ? er.message : "Could not save." }); }
    });
  }
  function match() {
    start(async () => {
      const r = await matchUsersAndResources();
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
    });
  }

  const matched = users === resources && !rows.length;
  return (
    <section className="widget">
      <header>
        Users {users} · Resources {resources}{seats > 0 && <span className="muted small" style={{ fontWeight: 400 }}>(+{seats} open position{seats === 1 ? "" : "s"}, not counted)</span>}
        {matched ? <span className="loz done">Matched</span> : <span className="loz risk">{rows.length ? `${rows.length} Resources Without a Login` : "Not Matched"}</span>}
        <span className="wright">
          {rows.length > 0 && <button type="button" className="btn sm" onClick={() => setOpen((o) => !o)}>{open ? "Hide List" : "Show List"}</button>}
          <button type="button" className="btn sm" disabled={busy} onClick={match} title="Links resources and accounts by email, makes a login for every resource with an email and a resource record for every account">Match Users and Resources</button>
        </span>
      </header>
      <p className="muted small" style={{ marginTop: 0 }}>Every resource is a user. A resource gets its login as soon as it has an email (here, in Resource Contacts or on its profile); it signs in with an email code. Emails are never made up, so the people below wait for theirs.</p>
      {msg && <p className={msg.ok ? "ok small" : "err"}>{msg.text}</p>}
      {open && rows.length > 0 && (
        <>
          <div className="form-row" style={{ margin: "6px 0" }}>
            <button type="button" className="btn primary" disabled={busy || !typed.length} onClick={save}>{busy ? "Saving…" : `Save Emails and Create Logins${typed.length ? ` (${typed.length})` : ""}`}</button>
            <span className="muted small">Paste a column of emails from Excel to fill down.</span>
          </div>
          <table className="cg-table">
            <thead><tr><th>Resource</th><th>Designation</th><th style={{ minWidth: 280 }}>Work Email</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.id}>
                <td className={noEmailCls(r.email)} title={r.email ? undefined : NO_EMAIL_TITLE}><b>{r.name}</b></td>
                <td className="small">{r.designation || "–"}</td>
                <td className={`cg-cell${(emails[r.id] ?? "") ? " dirty" : ""}${errs[r.id] ? " bad" : ""}`}>
                  <input type="email" aria-label={`${r.name} email`} value={emails[r.id] ?? ""} placeholder="name@company.com" spellCheck={false}
                    onChange={(e) => { const v = e.target.value; setEmails((x) => ({ ...x, [r.id]: v })); }} onPaste={(e) => onPaste(e, i)} />
                  {errs[r.id] && <div className="cg-err">{errs[r.id]}</div>}
                </td>
              </tr>))}</tbody>
          </table>
        </>
      )}
    </section>
  );
}
