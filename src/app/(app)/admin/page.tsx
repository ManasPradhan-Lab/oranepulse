import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ALL_ROLES, AREA_LABEL, AREAS, canEdit, canView, isCustomer, level, ROLE_LABEL } from "@/lib/permissions";
import { createUser, importUsers, removeMembership, saveAi, saveOrgSettings, saveProgramSettings, setMembership, updateUser } from "@/server/admin/actions";
import { allProgramM6, orgM6, TIME_ZONES, tzLabel } from "@/server/settings/m6";
import { getAiSettings, keyStatus, MODELS, RECORD_TYPES, TYPE_LABEL } from "@/server/ask/settings";
import { pushConfigured } from "@/lib/push";
import "@/styles/m6.css";

export const metadata = { title: "Admin · Orane Pulse" };

type SP = { tab?: string; q?: string; u?: string; e?: string; saved?: string; imported?: string; role?: string };
const SHORT: Record<Role, string> = { CEO: "CEO", CFO: "CFO", ADMIN: "Admin", PORTFOLIO_MGR: "PfM", PROGRAM_MGR: "PgM", DELIVERY_MGR: "DM", MODULE_LEAD: "ML", ENGINEER: "Engineer", CONTRACTOR: "Contractor", HR_HEAD: "HR Head", HR_EXEC: "HR Exec", CUST_SPONSOR: "Sponsor", CUST_PM: "CPM", CUST_RESOURCE: "Cust. Resource" };
const LV_TEXT = { E: "Edit", A: "Approve", V: "View", O: "Own Items", "-": "Hidden" } as const;

export default async function AdminPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!canView(user.orgRole, "ADMIN")) redirect("/");
  const editor = canEdit(user.orgRole, "ADMIN");
  const tabs = [["users", "Users"], ["permissions", "Permission Matrix"], ["settings", "Settings"], ["ai", "AI Assistant"], ["system", "System"], ["audit", "Audit Log"]] as const;
  const tab = tabs.some(([k]) => k === sp.tab) ? sp.tab! : "users";
  const programs = await db.program.findMany({ select: { id: true, code: true, number: true, name: true }, orderBy: { number: "asc" } });

  let body: React.ReactNode = null;
  if (tab === "users") {
    const q = sp.q?.trim();
    const users = await db.user.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {},
      include: { memberships: { include: { program: { select: { code: true } } } }, customer: { select: { name: true } } }, orderBy: [{ active: "desc" }, { name: "asc" }], take: 500,
    });
    const sel = sp.u ? await db.user.findUnique({ where: { id: sp.u }, include: { memberships: { include: { program: true } } } }) : null;
    const customers = await db.customer.findMany({ select: { id: true, name: true } });
    const roleOpts = (cust: boolean) => ALL_ROLES.filter((r) => isCustomer(r) === cust);
    body = (
      <>
        <div className="m6-toolbar">
          <form className="form-row" action="/admin"><input type="hidden" name="tab" value="users" /><input name="q" defaultValue={sp.q} placeholder="Search Name or Email" className="m6-input" /><button className="btn">Search</button></form>
          <span className="grow" />
          {editor && <><a className="btn" href="/api/admin/users-template">Download Template</a>
            <form action={importUsers} className="form-row"><input type="file" name="file" accept=".csv,text/csv" required /><button className="btn">Import Users</button></form></>}
          <Link className="btn" href="/admin/access">Access Requests</Link>
        </div>
        <div className="cols" style={{ gridTemplateColumns: sel ? "1.4fr 1fr" : "1fr" }}>
          <section className="widget">
            <header>Users ({users.length})</header>
            <table>
              <thead><tr><th>Name</th><th>Email</th><th>Org Role</th><th>Programs</th><th>Status</th></tr></thead>
              <tbody>{users.map((u) => (
                <tr key={u.id} className={u.id === sp.u ? "unread" : ""}>
                  <td><Link href={`/admin?tab=users&u=${u.id}${q ? `&q=${encodeURIComponent(q)}` : ""}`}><b>{u.name}</b></Link>{u.title && <><br /><span className="small muted">{u.title}</span></>}</td>
                  <td className="small">{u.email}</td>
                  <td>{ROLE_LABEL[u.orgRole]}{u.customer && <><br /><span className="small muted">{u.customer.name}</span></>}</td>
                  <td className="small">{u.memberships.map((m) => `${m.program.code} (${ROLE_LABEL[m.role]})`).join(", ") || "–"}</td>
                  <td>{u.active ? <span className="loz done">Active</span> : <span className="loz">Disabled</span>}</td>
                </tr>))}</tbody>
            </table>
          </section>
          {sel && (
            <section className="widget">
              <header>{sel.name}</header>
              <form action={updateUser} className="m6-form">
                <input type="hidden" name="id" value={sel.id} />
                <label>Email</label><span>{sel.email}</span>
                <label>Org Role</label><select name="orgRole" defaultValue={sel.orgRole} disabled={!editor}>{roleOpts(isCustomer(sel.orgRole)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                <label>Title</label><input name="title" defaultValue={sel.title ?? ""} disabled={!editor} />
                <label>Active</label><label className="small"><input type="checkbox" name="active" defaultChecked={sel.active} disabled={!editor} /> Can sign in (turning off signs them out everywhere)</label>
                <span />{editor && <div><button className="btn primary">Save User</button></div>}
              </form>
              <h4>Program Roles</h4>
              <table><tbody>
                {sel.memberships.map((m) => (
                  <tr key={m.programId}><td>{m.program.number} · {m.program.code}</td><td>{ROLE_LABEL[m.role]}</td>
                    <td>{editor && <form action={removeMembership}><input type="hidden" name="userId" value={sel.id} /><input type="hidden" name="programId" value={m.programId} /><button className="btn sm danger">Remove</button></form>}</td></tr>
                ))}
                {!sel.memberships.length && <tr><td className="muted">No program roles.</td></tr>}
              </tbody></table>
              {editor && (
                <form action={setMembership} className="form-row" style={{ marginTop: 8 }}>
                  <input type="hidden" name="userId" value={sel.id} />
                  <select name="programId" className="m6-input" aria-label="Program">{programs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
                  <select name="role" className="m6-input" aria-label="Role" defaultValue={sel.orgRole}>{roleOpts(isCustomer(sel.orgRole)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                  <button className="btn">Add / Change Role</button>
                </form>
              )}
            </section>
          )}
        </div>
        {editor && (
          <section className="widget">
            <header>Add User</header>
            <form action={createUser} className="form-row">
              <input name="name" placeholder="Full Name" required className="m6-input" />
              <input name="email" type="email" placeholder="Work Email" required className="m6-input" />
              <select name="orgRole" className="m6-input" aria-label="Org role">{ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
              <input name="title" placeholder="Title / Designation" className="m6-input" />
              <select name="customerId" className="m6-input" aria-label="Customer"><option value="">Customer (customer roles only)</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <button className="btn primary">Add User</button>
            </form>
            <p className="muted small">New users sign in with &quot;Email Code&quot; the first time, then set a password with &quot;Forgot Password?&quot;.</p>
          </section>
        )}
      </>
    );
  } else if (tab === "permissions") {
    const preview = ALL_ROLES.find((r) => r === sp.role);
    body = (
      <>
        <section className="widget">
          <header>Permission Matrix</header>
          <p className="muted small">E Edit · A Approve · V View · O Own Items (sees the area, edits only what they own) · – Hidden. The role that applies is the person&apos;s role in each program. Contracts, P&amp;L, rates and compensation only for CEO, CFO, Admin, Portfolio and Program Manager. Changing the matrix is a code change (src/lib/permissions.ts) so it stays tested.</p>
          <table className="m6-matrix">
            <thead><tr><th>Area</th>{ALL_ROLES.map((r) => <th key={r} className="small"><Link href={`/admin?tab=permissions&role=${r}`} title={ROLE_LABEL[r]}>{SHORT[r]}</Link></th>)}</tr></thead>
            <tbody>{AREAS.map((a) => (
              <tr key={a}><td>{AREA_LABEL[a]}</td>{ALL_ROLES.map((r) => { const l = level(r, a); return <td key={r}><span className={`lv ${l === "-" ? "N" : l}`} title={`${ROLE_LABEL[r]}: ${LV_TEXT[l]}`}>{l}</span></td>; })}</tr>
            ))}</tbody>
          </table>
        </section>
        {preview && (
          <section className="widget">
            <header>What a {ROLE_LABEL[preview]} Can Do</header>
            <ul>{AREAS.map((a) => <li key={a}><b>{AREA_LABEL[a]}</b>: {LV_TEXT[level(preview, a)]}</li>)}</ul>
          </section>
        )}
      </>
    );
  } else if (tab === "settings") {
    const org = await orgM6();
    const sets = await allProgramM6(programs.map((p) => p.id));
    const modules = await db.module.findMany({ where: { stream: { programId: { in: programs.map((p) => p.id) } } }, select: { id: true, code: true, name: true, stream: { select: { programId: true } } }, orderBy: { code: "asc" } });
    const tzOpts = (v: string) => [...new Set([...TIME_ZONES, v])].map((z) => <option key={z} value={z}>{tzLabel(z)}</option>);
    body = (
      <>
        <section className="widget">
          <header>Organisation</header>
          <form action={saveOrgSettings} className="m6-form">
            <label>Personal Vault Unlock</label>
            <select name="vaultUnlock" defaultValue={org.vaultUnlock} disabled={!editor}>
              <option value="PASSPHRASE">Passphrase Only (Default)</option>
              <option value="PASSPHRASE_AND_CODE">Passphrase + Emailed Code</option>
            </select>
            <label>General Meetings Time Zone</label>
            <select name="generalTimeZone" defaultValue={org.generalTimeZone} disabled={!editor}>{tzOpts(org.generalTimeZone)}</select>
            <span />{editor && <div><button className="btn primary">Save</button></div>}
          </form>
          <p className="muted small">Town halls and other meetings with no program use this time zone. &quot;Local Office Time&quot; means 10:00 is 10:00 wherever the meeting is held, as in the prototype.</p>
        </section>
        <section className="widget">
          <header>Per Program</header>
          <table>
            <thead><tr><th>Program</th><th>Meeting Time Zone</th><th>Meeting Actions Become Tasks</th><th>Tasks Without a Module Go To</th><th /></tr></thead>
            <tbody>{programs.map((p) => {
              const v = sets.get(p.id)!;
              const fid = `ps-${p.id}`;
              return (
                <tr key={p.id}>
                  <td><b>{p.number} · {p.code}</b><br /><span className="small muted">{p.name}</span><form id={fid} action={saveProgramSettings}><input type="hidden" name="programId" value={p.id} /></form></td>
                  <td><select form={fid} name="timeZone" defaultValue={v.timeZone} disabled={!editor} className="m6-input">{tzOpts(v.timeZone)}</select></td>
                  <td><select form={fid} name="actionTasks" defaultValue={v.actionTasks} disabled={!editor} className="m6-input">
                    <option value="ALWAYS">Always, for the Owner (Default)</option>
                    <option value="WHEN_MODULE">Only When the Meeting Has a Module</option>
                    <option value="NEVER">Never (Create Task by Hand)</option>
                  </select></td>
                  <td><select form={fid} name="fallbackModuleId" defaultValue={v.fallbackModuleId ?? ""} disabled={!editor} className="m6-input">
                    <option value="">General (Program Level)</option>
                    {modules.filter((m) => m.stream.programId === p.id && m.code !== "GEN").map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
                  </select></td>
                  <td>{editor && <button form={fid} className="btn sm primary">Save</button>}</td>
                </tr>
              );
            })}</tbody>
          </table>
          <p className="muted small">Every action lands on its owner&apos;s MyPulse as a task. When the meeting has modules, the task goes to the first one; otherwise to the module chosen here, or the program&apos;s General (Program Level) bucket. Actions from General meetings (no program) stay personal actions on the owner&apos;s MyPulse.</p>
        </section>
      </>
    );
  } else if (tab === "ai") {
    const s = await getAiSettings();
    const logs = await db.askLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    const names = new Map((await db.user.findMany({ where: { id: { in: logs.map((l) => l.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    body = (
      <>
        <section className="widget">
          <header>AI Assistant (Ask Pulse)</header>
          <p className="warnbox">Keys stay on the server: the browser never sees them and never calls Gemini or Claude directly. On Gemini&apos;s free tier Google may use prompts and answers to improve its products: fine for sample data; before real customer data, use Gemini&apos;s paid tier or Claude.</p>
          <form action={saveAi} className="m6-form" style={{ marginTop: 10 }}>
            <label>Provider</label>
            <select name="provider" defaultValue={s.provider} disabled={!editor}><option value="gemini">Google Gemini (default)</option><option value="claude">Anthropic Claude</option></select>
            <label>Model</label>
            <select name="model" defaultValue={s.model} disabled={!editor}>{[...MODELS.gemini, ...MODELS.claude].map((m) => <option key={m}>{m}</option>)}</select>
            <label>Gemini Key</label><span className="small">{keyStatus(s, "gemini")}</span>
            <label>Claude Key</label><span className="small">{keyStatus(s, "claude")}</span>
            {editor && <><label>Set Key</label><div className="form-row"><input name="apiKey" type="password" autoComplete="off" placeholder="Paste a key for the provider above" style={{ flex: 1 }} /><label className="small"><input type="checkbox" name="clearKey" /> Remove the stored key</label></div></>}
            <label>Questions per Person per Day</label><input name="maxPerDay" type="number" min={1} max={1000} defaultValue={s.maxPerDay} disabled={!editor} style={{ width: 90 }} />
            <label>Records per Answer</label><input name="recordsPerAnswer" type="number" min={3} max={30} defaultValue={s.recordsPerAnswer} disabled={!editor} style={{ width: 90 }} />
            <label>Searched</label><div className="m6-checks">{RECORD_TYPES.map((t) => <label key={t}><input type="checkbox" name="types" value={t} defaultChecked={s.types.includes(t)} disabled={!editor} />{TYPE_LABEL[t]}</label>)}</div>
            <label>Customers</label><label className="small"><input type="checkbox" name="customersCanAsk" defaultChecked={s.customersCanAsk} disabled={!editor} /> Customer users can ask (they only ever see their own program&apos;s customer-visible records)</label>
            <span />{editor && <div><button className="btn primary">Save</button></div>}
          </form>
        </section>
        <section className="widget">
          <header>Question Log</header>
          <table><thead><tr><th>When (UTC)</th><th>Who</th><th>Question</th><th>Provider</th><th>Cited</th><th>Hidden</th><th>ms</th></tr></thead><tbody>
            {logs.map((l) => <tr key={l.id}><td className="small">{formatDate(l.createdAt)} {l.createdAt.toISOString().slice(11, 16)}</td><td>{names.get(l.userId)}</td><td>{l.question}</td><td className="small">{l.provider}{l.model ? ` · ${l.model}` : ""}{!l.ok && <span className="loz late"> Failed</span>}</td><td className="small">{l.refs.join(", ")}</td><td>{l.hidden}</td><td>{l.ms}</td></tr>)}
            {!logs.length && <tr><td colSpan={7} className="muted">No questions yet.</td></tr>}
          </tbody></table>
        </section>
      </>
    );
  } else if (tab === "system") {
    const tokens = await db.pushToken.count();
    const rows: [string, boolean, string][] = [
      ["Push Alerts (Firebase Cloud Messaging)", pushConfigured(), "FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY on the server; NEXT_PUBLIC_FIREBASE_CONFIG and NEXT_PUBLIC_FIREBASE_VAPID_KEY for browsers. See docs/firebase-push.md."],
      ["Browser Push Setup", !!process.env.NEXT_PUBLIC_FIREBASE_CONFIG && !!process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY, `${tokens} devices registered.`],
      ["Outgoing Email (SMTP)", !!process.env.SMTP_URL, "Without SMTP_URL, emails are printed in the server log."],
      ["Vault Server Key", (process.env.VAULT_SERVER_KEY ?? "").length >= 32, "VAULT_SERVER_KEY (32+ random characters) encrypts service account passwords and AI keys. Back it up: without it they cannot be read."],
      ["Secure Cookies (https)", process.env.COOKIE_SECURE === "true", "Set COOKIE_SECURE=true when served over https."],
    ];
    body = (
      <section className="widget">
        <header>System Settings</header>
        <table><tbody>{rows.map(([n, ok, d]) => <tr key={n}><td><b>{n}</b></td><td>{ok ? <span className="loz done">Ready</span> : <span className="loz risk">Not Set</span>}</td><td className="small">{d}</td></tr>)}</tbody></table>
      </section>
    );
  } else {
    const logs = await db.auditLog.findMany({ orderBy: { at: "desc" }, take: 300, include: { user: { select: { name: true } } } });
    body = (
      <section className="widget">
        <header>Audit Log (Latest 300)</header>
        <table><thead><tr><th>When (UTC)</th><th>Who</th><th>Event</th><th>Record</th><th>Detail</th></tr></thead><tbody>
          {logs.map((l) => <tr key={l.id}><td className="small">{formatDate(l.at)} {l.at.toISOString().slice(11, 19)}</td><td>{l.user?.name ?? "–"}</td><td><span className="idchip">{l.action}</span></td><td className="small">{l.entity}</td><td className="small" style={{ maxWidth: 420, overflowWrap: "anywhere" }}>{l.detail ? JSON.stringify(l.detail) : ""}</td></tr>)}
        </tbody></table>
      </section>
    );
  }

  return (
    <>
      <div className="crumbs">Admin</div>
      <h1>Admin {!editor && <span className="loz">View Only</span>}</h1>
      <div className="tabs">{tabs.map(([k, l]) => <Link key={k} href={`/admin?tab=${k}`} className={tab === k ? "on" : ""}>{l}</Link>)}</div>
      {sp.e && <p className="err" style={{ marginTop: 8 }}>{sp.e}</p>}
      {sp.saved && <p className="ok small" style={{ marginTop: 8 }}>Saved.</p>}
      {sp.imported && <p className="ok small" style={{ marginTop: 8 }}>Imported {sp.imported} users.</p>}
      {body}
    </>
  );
}

