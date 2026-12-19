import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { ALL_ROLES, AREA_LABEL, AREAS, canEdit, canView, isCustomer, level, ROLE_LABEL } from "@/lib/permissions";
import { importUsers, removeMembership, saveAi, saveOrgSettings, setMembership } from "@/server/admin/actions";
import { orgM6, TIME_ZONES, tzLabel } from "@/server/settings/m6";
import { getAiSettings, keyStatus, MODELS, RECORD_TYPES, TYPE_LABEL } from "@/server/ask/settings";
import { pushConfigured } from "@/lib/push";
import { formatRef, REF_CODES, REF_WIDTH } from "@/lib/refs";
import { moveSequence, saveProjectType } from "@/server/admin/numbering";
import { ContactsGrid } from "@/components/admin/ContactsGrid";
import { AddUserButton, AddUsersGrid } from "@/components/admin/AddUsers";
import { ORANE_ORG } from "@/lib/userRows";
import { AutoSubmit } from "@/components/people/AutoSubmit";
import { UserPanel } from "@/components/admin/UserPanel";
import { MissingLogins } from "@/components/admin/MissingLogins";
import { isPlaceholder } from "@/lib/personSync";
import type { ContactRow } from "@/lib/contacts";
import "@/styles/m6.css";

export const metadata = { title: "Admin · Orane Pulse" };

type SP = { tab?: string; q?: string; org?: string; kind?: string; deleted?: string; u?: string; e?: string; saved?: string; imported?: string; role?: string };
const SHORT: Record<Role, string> = { CEO: "CEO", CFO: "CFO", ADMIN: "Admin", PORTFOLIO_MGR: "PfM", PROGRAM_MGR: "PgM", DELIVERY_MGR: "DM", MODULE_LEAD: "ML", ENGINEER: "Engineer", CONTRACTOR: "Contractor", HR_HEAD: "HR Head", HR_EXEC: "HR Exec", CUST_SPONSOR: "Sponsor", CUST_PM: "CPM", CUST_RESOURCE: "Cust. Resource" };
const LV_TEXT = { E: "Edit", A: "Approve", V: "View", O: "Own Items", "-": "Hidden" } as const;

export default async function AdminPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!canView(user.orgRole, "ADMIN")) redirect("/");
  const editor = canEdit(user.orgRole, "ADMIN");
  // Resource Contacts (email, phone, passwords) is for Admin only, not for roles that can only view Admin.
  const isAdmin = editor && user.orgRole === "ADMIN";
  const allTabs = [["users", "Users"], ["contacts", "Resource Contacts"], ["permissions", "Permission Matrix"], ["settings", "Settings"], ["ai", "AI Assistant"], ["numbering", "Numbering"], ["system", "System"], ["audit", "Audit Log"]] as const;
  const tabs = allTabs.filter(([k]) => k !== "contacts" || isAdmin);
  const tab = tabs.some(([k]) => k === sp.tab) ? sp.tab! : "users";
  const programs = await db.program.findMany({ select: { id: true, code: true, number: true, name: true, closedAt: true }, orderBy: { number: "asc" } });

  let body: React.ReactNode = null;
  if (tab === "users") {
    // Manas (19 Dec): list on the left, the clicked user on the right (always), Internal and Customer tabs, org filter for customers.
    const q = sp.q?.trim();
    const kind = sp.kind === "customer" ? "customer" : "internal";
    const org = kind === "customer" ? sp.org || "" : "";
    const search = q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }, { resource: { phone: { contains: q } } }] } : {};
    const side = kind === "customer" ? { customerId: org ? org : { not: null } } : { customerId: null };
    const [users, counts, customers, allPrograms] = await Promise.all([
      db.user.findMany({
        where: { ...search, ...side },
        include: { memberships: { include: { program: { select: { code: true } } } }, customer: { select: { name: true } }, resource: { select: { phone: true, location: true } } },
        orderBy: [{ active: "desc" }, { name: "asc" }], take: 500,
      }),
      Promise.all([db.user.count({ where: { customerId: null } }), db.user.count({ where: { customerId: { not: null } } })]),
      db.customer.findMany({ select: { id: true, name: true, active: true }, orderBy: { name: "asc" } }),
      db.program.findMany({ where: { closedAt: null }, select: { code: true, number: true, name: true, customer: { select: { name: true } } }, orderBy: { number: "asc" } }),
    ]);
    const [userTotal, resourceTotal, noLogin] = editor ? await Promise.all([
      db.user.count(), db.resource.count(),
      db.resource.findMany({ where: { userId: null }, select: { id: true, name: true, designation: true, phone: true, email: true }, orderBy: { name: "asc" } }),
    ]) : [0, 0, []];
    const seats = noLogin.filter((r) => isPlaceholder(r.name)).length; // open positions: seats, not people
    const selId = sp.u && users.some((u) => u.id === sp.u) ? sp.u : sp.u ?? users[0]?.id;
    const sel = selId ? await db.user.findUnique({ where: { id: selId }, include: { memberships: { include: { program: true } }, resource: { select: { phone: true, location: true } } } }) : null;
    const orgName = kind === "internal" ? ORANE_ORG : customers.find((c) => c.id === org)?.name;
    const roleOpts = (cust: boolean) => ALL_ROLES.filter((r) => isCustomer(r) === cust);
    const lists = {
      roles: ALL_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r], customer: isCustomer(r) })),
      orgs: [{ value: "orane", label: ORANE_ORG }, ...customers.filter((c) => c.active || c.id === org).map((c) => ({ value: c.id, label: c.name }))],
      programs: allPrograms.map((p) => ({ code: p.code, label: `${p.number} · ${p.code} · ${p.name}`, org: p.customer?.name ?? ORANE_ORG })),
    };
    const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries({ tab: "users", kind, q, org: org || undefined, ...o }).filter(([, v]) => v) as [string, string][]).toString();
    body = (
      <>
        <div className="tabs sub">
          <Link href="/admin?tab=users&kind=internal" className={kind === "internal" ? "on" : ""}>Internal ({counts[0]})</Link>
          <Link href="/admin?tab=users&kind=customer" className={kind === "customer" ? "on" : ""}>Customer ({counts[1]})</Link>
        </div>
        <div className="m6-toolbar">
          <AutoSubmit className="form-row"><input type="hidden" name="tab" value="users" /><input type="hidden" name="kind" value={kind} />
            {kind === "customer" && (
              <select name="org" defaultValue={org} className="m6-input" aria-label="Organization">
                <option value="">All Customers</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <input name="q" defaultValue={sp.q} placeholder="Search Name, Email or Phone" className="m6-input" data-screen-search /><button className="btn">Search</button></AutoSubmit>
          <span className="grow" />
          {editor && <><AddUserButton lists={lists} org={orgName} /><a className="btn" href="/api/admin/users-template">Download Template</a>
            <form action={importUsers} className="form-row"><input type="file" name="file" accept=".csv,text/csv" required /><button className="btn">Import Users</button></form></>}
          <Link className="btn" href="/admin/access">Access Requests</Link>
        </div>
        {editor && <MissingLogins users={userTotal} resources={resourceTotal - seats} seats={seats} rows={noLogin.filter((r) => !isPlaceholder(r.name)).map((r) => ({ id: r.id, name: r.name, designation: r.designation ?? "", phone: r.phone ?? "", email: r.email ?? "" }))} />}
        {sp.deleted && <p className="ok small">{sp.deleted} was deleted. Their records stay with the name left blank.</p>}
        <div className="cols up-cols">
          <section className="widget">
            <header>{kind === "customer" ? "Customer Users" : "Internal Users"} ({users.length}){orgName && kind === "customer" && <span className="muted small" style={{ fontWeight: 400 }}>· {orgName}</span>}</header>
            <table>
              <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Org Role</th><th>Programs</th><th>Status</th></tr></thead>
              <tbody>{users.map((u) => (
                <tr key={u.id} className={u.id === sel?.id ? "unread" : ""}>
                  <td><Link href={`/admin?${qs({ u: u.id })}`}><b>{u.name}</b></Link>{u.title && <><br /><span className="small muted">{u.title}</span></>}</td>
                  <td className="small">{u.email}</td>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{u.resource?.phone || "–"}</td>
                  <td>{ROLE_LABEL[u.orgRole]}{u.customer && <><br /><span className="small muted">{u.customer.name}</span></>}</td>
                  <td className="small">{u.globalAccess && !isCustomer(u.orgRole) ? <span className="loz prog">Global</span> : u.memberships.map((m) => `${m.program.code} (${ROLE_LABEL[m.role]})`).join(", ") || "–"}</td>
                  <td>{u.active ? <span className="loz done">Active</span> : <span className="loz">Inactive</span>}</td>
                </tr>))}
                {!users.length && <tr><td colSpan={6} className="muted">No users here yet. Add them with + Add User or the grid below.</td></tr>}
              </tbody>
            </table>
          </section>
          {sel ? (
            <div>
              <UserPanel key={sel.id} editor={editor} backHref={`/admin?${qs({})}`} roles={lists.roles} customers={customers}
                user={{ id: sel.id, name: sel.name, email: sel.email, location: sel.resource?.location ?? "", phone: sel.resource?.phone ?? "", orgRole: sel.orgRole, title: sel.title ?? "", active: sel.active, globalAccess: sel.globalAccess, customerId: sel.customerId, hasPassword: !!sel.passwordHash, isSelf: sel.id === user.id }} />
              <section className="widget">
                <header>Program Roles</header>
                <table><tbody>
                  {sel.memberships.map((m) => (
                    <tr key={m.programId}><td>{m.program.number} · {m.program.code}</td><td>{ROLE_LABEL[m.role]}</td>
                      <td>{editor && <form action={removeMembership}><input type="hidden" name="userId" value={sel.id} /><input type="hidden" name="programId" value={m.programId} /><button className="btn sm danger">Remove</button></form>}</td></tr>
                  ))}
                  {!sel.memberships.length && <tr><td className="muted">{sel.globalAccess ? "Global User: opens every program as their org role." : "No program roles."}</td></tr>}
                </tbody></table>
                {editor && (
                  <form action={setMembership} className="form-row" style={{ marginTop: 8 }}>
                    <input type="hidden" name="userId" value={sel.id} />
                    <select name="programId" className="m6-input" aria-label="Program">{programs.filter((p) => !p.closedAt).map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
                    <select name="role" className="m6-input" aria-label="Role" defaultValue={sel.orgRole}>{roleOpts(isCustomer(sel.orgRole)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                    <button className="btn">Add / Change Role</button>
                  </form>
                )}
              </section>
            </div>
          ) : <section className="widget"><p className="muted">Pick a user on the left.</p></section>}
        </div>
        {editor && <AddUsersGrid lists={lists} org={orgName} />}
      </>
    );
  } else if (tab === "contacts") {
    const [resources, loose] = await Promise.all([
      db.resource.findMany({ include: { user: { select: { id: true, email: true, orgRole: true, active: true, passwordHash: true } } }, orderBy: { name: "asc" } }),
      db.user.findMany({ where: { resource: null }, select: { id: true, name: true, email: true, title: true, orgRole: true, active: true, passwordHash: true }, orderBy: { name: "asc" } }),
    ]);
    // Only "is a password set" leaves the server, never the hash.
    const rows: ContactRow[] = [
      ...resources.map((r) => ({
        key: `r:${r.id}`, name: r.name, designation: r.designation ?? "", status: r.status, email: r.user?.email ?? r.email ?? "", phone: r.phone ?? "",
        account: r.user ? { userId: r.user.id, role: r.user.orgRole, active: r.user.active, hasPassword: !!r.user.passwordHash } : null,
      })),
      ...loose.map((u) => ({ key: `u:${u.id}`, name: u.name, designation: u.title ?? "", status: "", email: u.email, phone: "", account: { userId: u.id, role: u.orgRole, active: u.active, hasPassword: !!u.passwordHash } })),
    ].sort((a, b) => a.name.localeCompare(b.name));
    body = <ContactsGrid rows={rows} selfUserId={user.id} roles={ALL_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r], customer: isCustomer(r) }))} />;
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
          <p className="small">Meeting time zone and how meeting actions become tasks are set per program, with the other program settings:</p>
          <div className="form-row">{programs.map((p) => <Link key={p.id} className="btn" href={`/programs/${p.code}/settings`}>{p.number} · {p.code} Settings</Link>)}</div>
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
  } else if (tab === "numbering") {
    const [types, seqs] = await Promise.all([db.projectType.findMany({ orderBy: { digit: "asc" } }), db.sequence.findMany()]);
    const nextOf = new Map(seqs.map((x) => [`${x.programId}:${x.code}`, x.next]));
    const usedDigits = new Set(types.map((t) => t.digit));
    const free = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !usedDigits.has(d));
    body = (
      <>
        <section className="widget">
          <header>Engagement Types</header>
          <p className="small muted">The first digit of every project number: 2001 is the first Digital Transformation program. Renaming a type doesn&apos;t change any number.</p>
          <table><thead><tr><th>Digit</th><th>Name</th><th>Programs</th></tr></thead><tbody>
            {types.map((t) => (
              <tr key={t.digit}><td><b>{t.digit}</b>xxx</td>
                <td>{editor ? <form action={saveProjectType} className="form-row"><input type="hidden" name="digit" value={t.digit} /><input name="name" defaultValue={t.name} className="m6-input" aria-label={`Name of type ${t.digit}`} /><button className="btn sm">Rename</button></form> : t.name}</td>
                <td className="small">{programs.filter((p) => Math.floor(p.number / 1000) === t.digit).map((p) => `${p.number} ${p.code}`).join(", ") || "–"}</td></tr>))}
          </tbody></table>
          {editor && free.length > 0 && <form action={saveProjectType} className="form-row" style={{ marginTop: 10 }}>
            <select name="digit" aria-label="Digit">{free.map((d) => <option key={d} value={d}>{d}</option>)}</select>
            <input name="name" placeholder="New type, e.g. Managed Services" className="m6-input" required aria-label="Type name" /><button className="btn">Add Type</button></form>}
        </section>
        <section className="widget">
          <header>Next Reference Numbers</header>
          <p className="small muted">Format &lt;project no&gt;-&lt;code&gt;-&lt;number&gt;. Numbers never reset and are never reused, so you can only move one forward, for example to carry on from an old tracker.</p>
          <div className="scroll-x"><table><thead><tr><th>Program</th>{REF_CODES.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>
            {programs.map((p) => (
              <tr key={p.id}><td><b>{p.number}</b> {p.code}</td>{REF_CODES.map((c) => <td key={c} className="small">{formatRef(p.number, c, nextOf.get(`${p.id}:${c}`) ?? 1).slice(5)}</td>)}</tr>))}
          </tbody></table></div>
          {editor && <form action={moveSequence} className="form-row" style={{ marginTop: 10 }}>
            <select name="programId" aria-label="Program">{programs.map((p) => <option key={p.id} value={p.id}>{p.number} {p.code}</option>)}</select>
            <select name="code" aria-label="Code">{REF_CODES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
            <input name="next" type="number" min={2} required placeholder="Next number" className="m6-input" style={{ width: 130 }} aria-label="Next number" />
            <button className="btn">Move Forward</button>
            <span className="small muted">Widths: {REF_CODES.map((c) => `${c} ${REF_WIDTH[c]}`).join(", ")}</span>
          </form>}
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
      <div className="tabs">{tabs.map(([k, l]) => <Link key={k} href={`/admin?tab=${k}`} className={tab === k ? "on" : ""}>{l}</Link>)}<Link href="/masters" title="Every dropdown list: portfolios, customers, designations, locations…">Masters ↗</Link></div>
      {sp.e && <p className="err" style={{ marginTop: 8 }}>{sp.e}</p>}
      {sp.saved && <p className="ok small" style={{ marginTop: 8 }}>Saved.</p>}
      {sp.imported && <p className="ok small" style={{ marginTop: 8 }}>Imported {sp.imported} users.</p>}
      {body}
    </>
  );
}

