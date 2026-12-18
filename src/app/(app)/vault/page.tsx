import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ALL_ROLES, isCustomer, ROLE_LABEL } from "@/lib/permissions";
import { DateInput } from "@/components/DateInput";
import { MyVault } from "@/components/m6/MyVault";
import { RevealAccount } from "@/components/m6/RevealAccount";
import { canManageAccounts, canRevealAccount, canSeeAccount, changeDue, hasVault, REGISTER_STATUSES, registerFlag, registerScope } from "@/server/vault/rules";
import { deleteServiceAccount, importRegister, saveRegisterEntry, saveServiceAccount } from "@/server/vault/actions";
import { orgM6 } from "@/server/settings/m6";
import "@/styles/m6.css";

export const metadata = { title: "Vault · Orane Pulse" };

type SP = { tab?: string; e?: string; saved?: string; imported?: string };

export default async function VaultPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!hasVault(user)) redirect("/");
  const scope = registerScope(user);
  const isAdmin = user.orgRole === "ADMIN";
  const tabs = [["my", "My Vault"], ["service", "Service Accounts"], ...(scope ? [["register", "Team Access Register"]] : []), ["audit", "Audit"]] as const;
  const tab = tabs.some(([k]) => k === sp.tab) ? sp.tab! : "my";
  const programs = await db.program.findMany({ select: { id: true, code: true, number: true }, orderBy: { number: "asc" } });
  const pcode = (id: string | null) => programs.find((p) => p.id === id)?.code ?? "Org-wide";

  let body: React.ReactNode = null;
  if (tab === "my") {
    const keyInfo = await db.vaultKey.findUnique({ where: { userId: user.id }, select: { salt: true, iterations: true, check: true, checkIv: true } });
    const entries = await db.vaultEntry.findMany({ where: { userId: user.id }, orderBy: [{ folder: "asc" }, { system: "asc" }] });
    const codeRequired = (await orgM6()).vaultUnlock === "PASSPHRASE_AND_CODE";
    body = <MyVault keyInfo={keyInfo} codeRequired={codeRequired} count={entries.length} entries={codeRequired ? [] : entries.map((e) => ({ id: e.id, system: e.system, host: e.host, folder: e.folder, cipher: e.cipher, iv: e.iv, changedAt: e.changedAt.toISOString(), changeDue: changeDue(e.changedAt) }))} />;
  } else if (tab === "service") {
    const all = await db.serviceAccount.findMany({ orderBy: [{ system: "asc" }], select: { id: true, programId: true, system: true, loginId: true, host: true, revealRoles: true, ownerId: true, rotateBy: true, notes: true, changedAt: true } });
    const list = all.filter((a) => canSeeAccount(user, a));
    const manageable = [null, ...programs.map((p) => p.id)].filter((id) => canManageAccounts(user, id));
    const owners = new Map((await db.user.findMany({ where: { id: { in: list.map((a) => a.ownerId ?? "") } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    body = (
      <>
        <section className="widget">
          <header>Shared Service Accounts</header>
          <p className="muted small">Team logins not tied to a person (RFC users, SFTP). Encrypted on the server; revealing needs your role on the list plus a one-time code by email. Every reveal is audited.</p>
          <table>
            <thead><tr><th>System</th><th>Program</th><th>User ID</th><th>Host</th><th>Who Can Reveal</th><th>Owner</th><th>Rotate By</th><th>Password</th><th /></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td><b>{a.system}</b>{changeDue(a.changedAt) && <> <span className="loz risk">Change Due</span></>}</td>
                  <td>{pcode(a.programId)}</td><td className="secret">{a.loginId}</td><td className="small">{a.host}</td>
                  <td className="small">{["Admin", ...a.revealRoles.map((r) => ROLE_LABEL[r as keyof typeof ROLE_LABEL])].join(", ")}</td>
                  <td>{a.ownerId ? owners.get(a.ownerId) : "–"}</td>
                  <td>{a.rotateBy ? <span className={a.rotateBy < new Date() ? "loz late" : ""}>{formatDate(a.rotateBy)}</span> : "–"}</td>
                  <td>{canRevealAccount(user, a) ? <RevealAccount id={a.id} /> : <span className="muted">Hidden</span>}</td>
                  <td>{canManageAccounts(user, a.programId) && <form action={deleteServiceAccount}><input type="hidden" name="id" value={a.id} /><button className="btn sm danger" aria-label="Delete">✕</button></form>}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={9} className="muted">No service accounts you can see.</td></tr>}
            </tbody>
          </table>
        </section>
        {manageable.length > 0 && (
          <section className="widget">
            <header>Add Service Account</header>
            <form action={saveServiceAccount} className="m6-form">
              <label>Program</label>
              <select name="programId">{manageable.map((id) => <option key={id ?? "org"} value={id ?? ""}>{pcode(id)}</option>)}</select>
              <label>System</label><input name="system" required placeholder="e.g. SAP PRD RFC" />
              <label>User ID</label><input name="loginId" required autoComplete="off" />
              <label>Host</label><input name="host" />
              <label>Password</label><input name="password" type="password" required autoComplete="new-password" />
              <label>Who Can Reveal</label>
              <div className="m6-checks">{ALL_ROLES.filter((r) => !isCustomer(r) && r !== "ADMIN").map((r) => <label key={r}><input type="checkbox" name="revealRoles" value={r} />{ROLE_LABEL[r]}</label>)}</div>
              <label>Rotate By</label><div><DateInput name="rotateBy" /></div>
              <label>Notes</label><input name="notes" />
              <span /><div><button className="btn primary">Save Encrypted</button></div>
            </form>
          </section>
        )}
      </>
    );
  } else if (tab === "register" && scope) {
    const entries = await db.accessRegisterEntry.findMany({ where: scope === "ALL" ? {} : { programId: { in: scope } }, orderBy: [{ person: "asc" }, { system: "asc" }] });
    const active = new Map((await db.user.findMany({ where: { id: { in: entries.map((e) => e.userId ?? "") } }, select: { id: true, active: true } })).map((u) => [u.id, u.active]));
    const systems = [...new Set(entries.map((e) => e.system))].sort();
    const persons = [...new Set(entries.map((e) => e.person))];
    const cell = (p: string, s: string) => entries.find((e) => e.person === p && e.system === s);
    const flagged = entries.map((e) => ({ e, f: registerFlag(e, e.userId ? active.get(e.userId) ?? null : null) })).filter((x) => x.f);
    const people = await db.user.findMany({ where: { active: true, NOT: { orgRole: { in: ["CUST_SPONSOR", "CUST_PM", "CUST_RESOURCE"] } } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    const myPrograms = programs.filter((p) => scope === "ALL" || scope.includes(p.id));
    body = (
      <>
        <div className="tiles">
          <div className="tile"><label>Logins Tracked</label><b>{entries.length}</b><span>{persons.length} people · {systems.length} systems</span></div>
          <div className="tile"><label>Expiring in 30 Days</label><b>{flagged.filter((x) => x.f === "Expiring" || x.f === "Expired").length}</b></div>
          <div className="tile"><label>Requested</label><b>{entries.filter((e) => e.status === "Requested").length}</b></div>
          <div className="tile"><label>Leavers With Access</label><b>{flagged.filter((x) => x.f === "Leaver Still Has Access").length}</b></div>
        </div>
        <section className="widget">
          <header>Team Access Register</header>
          <p className="muted small">Who holds which system login. User IDs and status only: personal passwords never go here.</p>
          <div className="m6-toolbar">
            <a className="btn" href="/api/vault/register-template">Download Template</a>
            <form action={importRegister} className="form-row"><input type="file" name="file" accept=".csv,text/csv" required /><button className="btn">Import CSV</button></form>
          </div>
          <table>
            <thead><tr><th>Person</th>{systems.map((s) => <th key={s}>{s}</th>)}</tr></thead>
            <tbody>
              {persons.map((p) => (
                <tr key={p}><td><b>{p}</b></td>{systems.map((s) => {
                  const e = cell(p, s);
                  if (!e) return <td key={s} className="muted">–</td>;
                  const f = registerFlag(e, e.userId ? active.get(e.userId) ?? null : null);
                  return <td key={s} title={e.note ?? ""}><span className="secret small">{e.loginId ?? ""}</span><br /><span className={`loz ${e.status === "Active" ? "done" : e.status === "Requested" ? "prog" : e.status === "Remove" ? "late" : ""}`}>{e.status}</span>{e.expiresOn && <span className="small muted"> {formatDate(e.expiresOn)}</span>}{f && f !== e.status && <><br /><span className="loz late">{f}</span></>}</td>;
                })}</tr>
              ))}
              {!persons.length && <tr><td className="muted">No entries yet. Add one below or import the template.</td></tr>}
            </tbody>
          </table>
        </section>
        <section className="widget">
          <header>Add or Update a Login</header>
          <form action={saveRegisterEntry} className="form-row">
            <select name="programId" aria-label="Program">{scope === "ALL" && <option value="">Org-wide</option>}{myPrograms.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select>
            <select name="userId" aria-label="Person" required><option value="">Person</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
            <input name="system" placeholder="System, e.g. SAP QAS" required list="systems" />
            <datalist id="systems">{["SAP DEV", "SAP QAS", "SAP PRD", "VPN", "Client Email", "SolMan", ...systems].map((s) => <option key={s} value={s} />)}</datalist>
            <input name="loginId" placeholder="User ID" />
            <select name="status" aria-label="Status">{REGISTER_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            <DateInput name="expiresOn" />
            <input name="note" placeholder="Note" />
            <button className="btn primary">Save</button>
          </form>
        </section>
      </>
    );
  } else {
    const where = isAdmin
      ? { entity: { in: ["Vault", "VaultEntry", "ServiceAccount", "AccessRegisterEntry"] } }
      : { userId: user.id, entity: { in: ["Vault", "VaultEntry", "ServiceAccount"] } };
    const logs = await db.auditLog.findMany({ where, orderBy: { at: "desc" }, take: 300, include: { user: { select: { name: true } } } });
    body = (
      <section className="widget">
        <header>Vault Audit {isAdmin ? "(Everyone)" : "(Your Activity)"}</header>
        <p className="muted small">Every unlock, reveal, copy, change and failed code, kept 2 years, read-only. Secrets are never logged.</p>
        <table><thead><tr><th>When (UTC)</th><th>Who</th><th>Event</th><th>Entry</th><th>Detail</th></tr></thead><tbody>
          {logs.map((l) => <tr key={l.id}><td className="small">{formatDate(l.at)} {l.at.toISOString().slice(11, 19)}</td><td>{l.user?.name ?? "–"}</td><td><span className="idchip">{l.action}</span></td><td className="small">{l.entity}</td><td className="small">{l.detail ? JSON.stringify(l.detail) : ""}</td></tr>)}
          {!logs.length && <tr><td colSpan={5} className="muted">Nothing logged yet.</td></tr>}
        </tbody></table>
      </section>
    );
  }

  return (
    <>
      <div className="crumbs">Vault</div>
      <h1>Vault</h1>
      <div className="tabs">{tabs.map(([k, l]) => <Link key={k} href={`/vault?tab=${k}`} className={tab === k ? "on" : ""}>{l}</Link>)}</div>
      {sp.e && <p className="err" style={{ marginTop: 8 }}>{sp.e}</p>}
      {sp.saved && <p className="ok small" style={{ marginTop: 8 }}>Saved.</p>}
      {sp.imported && <p className="ok small" style={{ marginTop: 8 }}>Imported {sp.imported} rows.</p>}
      {body}
    </>
  );
}
